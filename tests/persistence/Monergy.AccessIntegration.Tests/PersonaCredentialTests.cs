using System.Security.Cryptography;
using Microsoft.Extensions.Configuration;
using Monergy.Contracts;
using Monergy.Services.CustomerIdentity.Application;
using Xunit;

namespace Monergy.AccessIntegration.Tests;

public sealed class PersonaCredentialTests
{
    [Fact]
    public async Task ActivationEmailCodeIsOpaqueAndCannotBeUsedForRecovery()
    {
        var fixture = new Fixture();
        var challenge = await fixture.Owner.RequestAsync(new("T001", "a300@example.test"), false, default);
        var row = Assert.IsType<RegistrationCode>(fixture.Repository.Queued);
        Assert.Equal(64, challenge.ChallengeId.Length);
        Assert.Equal("persona-activation", row.Purpose);
        Assert.Equal(34, row.ProtectedCode.Length);
        Assert.Throws<AuthenticationTagMismatchException>(() =>
            fixture.Protector.Unprotect("T001:persona-recovery", row.ChallengeHash, row.ProtectedCode));
    }

    [Fact]
    public async Task ActivationStoresCredentialButCannotIssueAUserSession()
    {
        var fixture = new Fixture();
        var challenge = await fixture.Owner.RequestAsync(new("T001", "a300@example.test"), false, default);
        var row = fixture.Repository.Queued!;
        var code = fixture.Protector.Unprotect("T001:persona-activation", row.ChallengeHash, row.ProtectedCode);
        var result = await fixture.Owner.ActivateAsync(new("T001", challenge.ChallengeId, code, Fixture.Password), default);
        Assert.Equal(true, result.GetType().GetProperty("activated")!.GetValue(result));
        Assert.True(fixture.Passwords.Verify(fixture.Repository.Identity!.PasswordHash, Fixture.Password));
        Assert.Equal(0, fixture.Sessions.Created);
    }

    [Fact]
    public async Task ActivatedAdvisorCanSignInOnlyWithCurrentActiveMembership()
    {
        var fixture = new Fixture();
        var received = await fixture.Owner.SignInAsync(new("T001", "a300@example.test", Fixture.Password), default);
        Assert.Equal("A300", received.ActorId);
        fixture.Membership.Active = false;
        await Assert.ThrowsAsync<TenantAccessException>(() =>
            fixture.Owner.SignInAsync(new("T001", "a300@example.test", Fixture.Password), default));
        Assert.Equal(1, fixture.Sessions.Created);
    }

    [Fact]
    public async Task PasswordRejectionNeverSelectsAnActorOrCreatesASession()
    {
        var fixture = new Fixture();
        await Assert.ThrowsAsync<TenantAccessException>(() =>
            fixture.Owner.SignInAsync(new("T001", "a300@example.test", "incorrect password"), default));
        await Assert.ThrowsAsync<TenantAccessException>(() =>
            fixture.Owner.SignInAsync(new("T002", "a300@example.test", Fixture.Password), default));
        Assert.Equal(0, fixture.Sessions.Created);
        Assert.False(fixture.Repository.LastValid);
    }

    [Fact]
    public async Task RecoveryIsPurposeBoundAndRacingCredentialsRevokeSession()
    {
        var fixture = new Fixture();
        var requested = await fixture.Owner.RequestAsync(new("T001", "a300@example.test"), true, default);
        var pending = fixture.Repository.Queued!;
        var code = fixture.Protector.Unprotect("T001:persona-recovery", pending.ChallengeHash, pending.ProtectedCode);
        _ = await fixture.Owner.RecoverAsync(new("T001", requested.ChallengeId, code,
            "another long secret value", new string('1', 32)), default);
        Assert.True(fixture.Passwords.Verify(fixture.Repository.Identity!.PasswordHash, "another long secret value"));
        fixture.Sessions.AfterCreate = () => fixture.Repository.Current = false;
        await Assert.ThrowsAsync<TenantAccessException>(() =>
            fixture.Owner.SignInAsync(new("T001", "a300@example.test", "another long secret value"), default));
        Assert.Equal(1, fixture.Sessions.Revoked);
    }

    [Fact]
    public async Task TesterWelcomeLinkIsOpaqueSingleUseAndNeverIssuesASession()
    {
        var fixture = new Fixture();
        var owner = new PersonaTesterActivation(fixture.Repository, fixture.Protector,
            fixture.Passwords, TimeProvider.System);
        var created = await owner.CreateWelcomeLinkAsync(
            new("T001", "a300@example.test", "/advisor", new string('a', 32)), default);
        var path = Assert.IsType<string>(created.GetType().GetProperty("welcomePath")!.GetValue(created));
        Assert.StartsWith("/welcome#tenant=T001&ticket=", path, StringComparison.Ordinal);
        Assert.DoesNotContain("a300@example.test", path, StringComparison.Ordinal);
        var ticket = path.Split("ticket=", StringSplitOptions.None)[1].Split('&')[0];

        var activated = await owner.ActivateAsync(new("T001", ticket, Fixture.Password), default);
        Assert.Equal(true, activated.GetType().GetProperty("activated")!.GetValue(activated));
        Assert.Equal(0, fixture.Sessions.Created);
        await Assert.ThrowsAsync<TenantAccessException>(() =>
            owner.ActivateAsync(new("T001", ticket, Fixture.Password), default));
    }

    [Fact]
    public async Task ProtectedTesterRecoveryChangesPasswordRevokesVersionAndIsSingleUse()
    {
        var fixture = new Fixture();
        var owner = new PersonaTesterActivation(fixture.Repository, fixture.Protector,
            fixture.Passwords, TimeProvider.System);
        var created = await owner.CreateRecoveryLinkAsync(
            new("T001", "a300@example.test", "/advisor", new string('c', 32)), default);
        var path = Assert.IsType<string>(created.GetType().GetProperty("welcomePath")!.GetValue(created));
        Assert.EndsWith("&mode=recovery", path, StringComparison.Ordinal);
        var ticket = path.Split("ticket=", StringSplitOptions.None)[1].Split('&')[0];

        var operation = new string('2', 32);
        var recovered = await owner.RecoverAsync(
            new("T001", ticket, "a replacement password 2026!", operation), default);
        Assert.Equal(true, recovered.GetType().GetProperty("recovered")!.GetValue(recovered));
        Assert.True(fixture.Passwords.Verify(fixture.Repository.Identity!.PasswordHash,
            "a replacement password 2026!"));
        Assert.Equal(2, fixture.Repository.Identity.CredentialVersion);
        var replay = await owner.RecoverAsync(
            new("T001", ticket, "a replacement password 2026!", operation), default);
        Assert.Equal(true, replay.GetType().GetProperty("recovered")!.GetValue(replay));
        Assert.Equal(1, fixture.Repository.RecoveryMutations);
        await Assert.ThrowsAsync<TenantAccessException>(() => owner.RecoverAsync(
            new("T001", ticket, "another replacement password 2026!", operation), default));
    }

    [Fact]
    public async Task TesterWelcomeRetryReusesSameSecretDerivedTicketAndExpiry()
    {
        var fixture = new Fixture();
        var owner = new PersonaTesterActivation(fixture.Repository, fixture.Protector,
            fixture.Passwords, TimeProvider.System);
        var request = new PersonaTesterWelcomeRequest(
            "T001", "a300@example.test", "/advisor", new string('b', 32));

        var first = await owner.CreateWelcomeLinkAsync(request, default);
        var second = await owner.CreateWelcomeLinkAsync(request, default);

        var firstPath = Assert.IsType<string>(
            first.GetType().GetProperty("welcomePath")!.GetValue(first));
        var secondPath = Assert.IsType<string>(
            second.GetType().GetProperty("welcomePath")!.GetValue(second));
        var firstExpiry = Assert.IsType<DateTimeOffset>(
            first.GetType().GetProperty("expiresAt")!.GetValue(first));
        var secondExpiry = Assert.IsType<DateTimeOffset>(
            second.GetType().GetProperty("expiresAt")!.GetValue(second));

        Assert.Equal(firstPath, secondPath);
        Assert.Equal(firstExpiry, secondExpiry);
        Assert.Equal(1, fixture.Repository.TesterIssues);
        Assert.DoesNotContain("a300@example.test", firstPath, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/access")]
    [InlineData("/advisor")]
    [InlineData("/dsa")]
    [InlineData("/lender")]
    [InlineData("/financial-professional")]
    [InlineData("/property-valuer")]
    [InlineData("/legal-advisor")]
    [InlineData("/operations-support")]
    public async Task TesterWelcomeAllowsOnlyImplementedPersonaWorkspaceDestinations(string returnPath)
    {
        var fixture = new Fixture();
        var owner = new PersonaTesterActivation(fixture.Repository, fixture.Protector,
            fixture.Passwords, TimeProvider.System);

        var created = await owner.CreateWelcomeLinkAsync(new(
            "T001", "a300@example.test", returnPath, new string('c', 32)), default);
        var path = Assert.IsType<string>(created.GetType().GetProperty("welcomePath")!.GetValue(created));

        Assert.EndsWith("&return=" + Uri.EscapeDataString(returnPath), path, StringComparison.Ordinal);
    }

    [Fact]
    public async Task TesterWelcomeRejectsAnUnimplementedWorkspaceDestination()
    {
        var fixture = new Fixture();
        var owner = new PersonaTesterActivation(fixture.Repository, fixture.Protector,
            fixture.Passwords, TimeProvider.System);

        var denied = await Assert.ThrowsAsync<TenantAccessException>(() =>
            owner.CreateWelcomeLinkAsync(new(
                "T001", "a300@example.test", "/platform-administration", new string('d', 32)), default));

        Assert.Equal("WELCOME_DESTINATION_INVALID", denied.Code);
        Assert.Equal(400, denied.StatusCode);
        Assert.Equal(0, fixture.Repository.TesterIssues);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")]
    [InlineData("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaag")]
    public async Task TesterWelcomeRejectsMissingOrInvalidRequestIdentity(string? requestId)
    {
        var fixture = new Fixture();
        var owner = new PersonaTesterActivation(fixture.Repository, fixture.Protector,
            fixture.Passwords, TimeProvider.System);

        var denied = await Assert.ThrowsAsync<TenantAccessException>(() =>
            owner.CreateWelcomeLinkAsync(new(
                "T001", "a300@example.test", "/advisor", requestId!), default));

        Assert.Equal("WELCOME_REQUEST_ID_INVALID", denied.Code);
        Assert.Equal(400, denied.StatusCode);
        Assert.Equal(0, fixture.Repository.TesterIssues);
    }

    private sealed class Fixture
    {
        internal const string Password = "a long password value";
        internal readonly CustomerPasswordPolicy Passwords = new();
        internal readonly CustomerEmailCodeProtector Protector =
            new(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
        internal readonly Repository Repository;
        internal readonly Membership Membership = new();
        internal readonly Sessions Sessions = new();
        internal readonly PersonaCredentialAccess Owner;

        internal Fixture()
        {
            var settings = new Dictionary<string, string?>
            {
                ["Monergy:ExecutionZone"] = "CI_EPHEMERAL",
                ["Monergy:AccessIntegration:Enabled"] = "true",
                ["Monergy:AccessIntegration:Identities:0:TenantId"] = "T001",
                ["Monergy:AccessIntegration:Identities:0:ActorId"] = "A300",
                ["Monergy:AccessIntegration:Identities:0:Token"] = new string('a', 32),
            };
            var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
            Repository = new(new("T001", "a300@example.test", "A300", Passwords.Hash(Password), 1));
            Owner = new(Repository, Protector, Passwords,
                new TenantSessionAuthority(Sessions, Membership, new ReferenceTenantAuthenticator(config)),
                TimeProvider.System);
        }
    }
    private sealed class Repository : IPersonaCredentialRepository
    {
        public PersonaCredentialIdentity? Identity;
        public Repository(PersonaCredentialIdentity identity) { Identity = identity; }
        public RegistrationCode? Queued;
        public int TesterIssues;
        public int RecoveryMutations;
        private string? testerHash;
        private DateTimeOffset? testerExpiresAt;
        private string? recoveryOperation;
        private string? recoveryFingerprint;
        public bool Current = true;
        public bool LastValid;
        public Task QueueAsync(string tenant, RegistrationCode challenge, CancellationToken ct)
        { Queued = challenge; return Task.CompletedTask; }
        public Task<DateTimeOffset?> QueueTesterAsync(
            string tenant, RegistrationCode challenge, CancellationToken ct)
        {
            if (tenant != "T001") return Task.FromResult<DateTimeOffset?>(null);
            if (testerHash == challenge.ChallengeHash && testerExpiresAt is not null)
                return Task.FromResult(testerExpiresAt);
            TesterIssues++;
            testerHash = challenge.ChallengeHash;
            testerExpiresAt = challenge.RequestedAt.AddMinutes(5);
            Queued = challenge;
            return Task.FromResult(testerExpiresAt);
        }
        public Task<DateTimeOffset?> QueueTesterRecoveryAsync(
            string tenant, RegistrationCode challenge, CancellationToken ct)
        {
            if (tenant != "T001" || Identity is null) return Task.FromResult<DateTimeOffset?>(null);
            Queued = challenge;
            return Task.FromResult<DateTimeOffset?>(challenge.RequestedAt.AddMinutes(5));
        }
        public Task<string?> ActivateAsync(string tenant, string hash, string verifier, string passwordHash, CancellationToken ct, bool localTester = false)
        {
            if (Queued is null || Queued.ChallengeHash != hash || Queued.CodeHash != verifier || tenant != "T001")
                return Task.FromResult<string?>(null);
            Identity = Identity! with { PasswordHash = passwordHash };
            Queued = null;
            testerHash = null;
            testerExpiresAt = null;
            return Task.FromResult<string?>(Identity.ActorId);
        }
        public Task<PersonaCredentialIdentity?> ReadAsync(string tenant, string email, CancellationToken ct) =>
            Task.FromResult<PersonaCredentialIdentity?>(
                Identity is not null && tenant == Identity.TenantId && email == Identity.Email ? Identity : null);
        public Task<bool> RecordAttemptAsync(PersonaCredentialIdentity current, bool valid, CancellationToken ct)
        { LastValid = valid; return Task.FromResult(true); }
        public Task<bool> IsCurrentAsync(PersonaCredentialIdentity current, CancellationToken ct) =>
            Task.FromResult(Current);
        public Task<bool> RecoverAsync(string tenant, string hash, string verifier, string newHash,
            string operationId, string resultFingerprint, CancellationToken ct)
        {
            if (tenant == "T001" && recoveryOperation == operationId && recoveryFingerprint == resultFingerprint)
                return Task.FromResult(true);
            if (Queued?.ChallengeHash != hash || Queued.CodeHash != verifier || tenant != "T001")
                return Task.FromResult(false);
            Identity = Identity! with { PasswordHash = newHash, CredentialVersion = Identity!.CredentialVersion + 1 };
            recoveryOperation = operationId;
            recoveryFingerprint = resultFingerprint;
            RecoveryMutations++;
            Queued = null;
            return Task.FromResult(true);
        }
    }
    private sealed class Membership : ITenantMembershipClient
    {
        public bool Active = true;
        public Task<TenantMembershipState> ReadAsync(string tenant, string actor, CancellationToken ct) =>
            Task.FromResult(new TenantMembershipState(tenant, actor, Active, 1, 1));
    }
    private sealed class Sessions : ITenantSessionRepository
    {
        public int Created, Revoked;
        public Action? AfterCreate;
        public Task<TenantSessionContext> CreateAsync(string tenant, string actor, string session, long version, CancellationToken ct)
        {
            Created++;
            AfterCreate?.Invoke();
            return Task.FromResult(new TenantSessionContext(tenant, actor, session, version,
                DateTimeOffset.UtcNow.AddMinutes(30)));
        }
        public Task<TenantSessionContext?> ReadCurrentAsync(string tenant, string session, CancellationToken ct) =>
            throw new NotSupportedException();
        public Task RevokeAsync(string tenant, string session, CancellationToken ct)
        { Revoked++; return Task.CompletedTask; }
        public Task<AccessManagementReceipt> ConsumeAsync(string tenant, string destination,
            AccessManagementEvent message, CancellationToken ct) => throw new NotSupportedException();
        public Task<bool> ReadyAsync(CancellationToken ct) => Task.FromResult(true);
    }
}
