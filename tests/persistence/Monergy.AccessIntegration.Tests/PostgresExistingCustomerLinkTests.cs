using Dapper;
using Microsoft.Extensions.Configuration;
using Monergy.Platform;
using Monergy.Services.CustomerIdentity.Application;
using Monergy.Services.CustomerIdentity.Infrastructure;
using Npgsql;
using System.Text.Json;
using Xunit;

namespace Monergy.AccessIntegration.Tests;

[Trait("Category", "Physical")]
[Collection("CustomerIdentityPhysicalOwners")]
public sealed class PostgresExistingCustomerLinkTests
{
    [Fact]
    public async Task ExistingCustomerLinkCommitsOneAtomicReplayableOwnerReceipt()
    {
        var runtime = Connection("AM05_CI_T001_RUNTIME", "T001", owner: false);
        var settings = new Dictionary<string, string?>
        {
            ["Monergy:ExecutionZone"] = "CI_EPHEMERAL",
            ["Monergy:AccessIntegration:Enabled"] = "true",
            ["Monergy:AccessIntegration:CustomerIdentityDatabases:T001"] = runtime,
            ["Monergy:AccessIntegration:CustomerIdentityDatabases:T002"] =
                Connection("AM05_CI_T002_RUNTIME", "T002", owner: false),
        };
        await using var sessions = new PostgresTenantSessions(
            new ConfigurationBuilder().AddInMemoryCollection(settings).Build());
        var repository = new PostgresExistingCustomerLink(sessions);
        await using var owner = new NpgsqlConnection(Connection("AM05_CI_T001_OWNER", "T001", owner: true));
        await owner.OpenAsync();

        var id = Guid.NewGuid().ToString("N");
        var actor = "ci-" + id;
        var email = "physical-" + id + "@example.test";
        var administrator = "ci-" + Guid.NewGuid().ToString("N");
        var administratorEmail = "physical-admin-" + id + "@example.test";
        var request = new ExistingCustomerLinkRequest(Guid.NewGuid().ToString("N"), actor,
            "Physical Customer " + id[..8]);
        string? customer = null;
        try
        {
            await SeedAdministratorAsync(owner, administrator, administratorEmail);
            var fixture = new { Actor = actor, Email = email, Password = new string('p', 72) };
            await owner.ExecuteAsync("""
                INSERT INTO customer_identity.tenant_principals(actor_id,normalized_email)
                VALUES(@Actor,@Email);
                """, fixture);
            await owner.ExecuteAsync("""
                INSERT INTO customer_identity.persona_credentials(actor_id,password_hash)
                VALUES(@Actor,@Password);
                """, fixture);

            var first = await repository.CreateAsync("T001", administrator,
                new(actor, email, 21), request, default);
            customer = first.CustomerId;
            var replay = await repository.CreateAsync("T001", administrator,
                new(actor, email, 21), request, default);

            Assert.Equal(first, replay);
            Assert.Equal(actor, first.ActorId);
            Assert.Equal(email, first.Email);
            Assert.Equal(administrator, first.RecordedBy);
            Assert.True(await owner.ExecuteScalarAsync<bool>("""
                SELECT c.active AND c.owner_actor_id=@Actor AND p.version=1
                  AND (SELECT count(*)=1 FROM customer_identity.customer_owner_link_receipts WHERE actor_id=@Actor)
                  AND (SELECT count(*)=1 FROM customer_identity.registration_events
                       WHERE actor_id=@Actor AND action='ADMIN_EXISTING_CUSTOMER_LINKED')
                FROM customer_identity.customers c
                JOIN customer_identity.customer_profiles p ON p.customer_id=c.customer_id
                WHERE c.customer_id=@Customer;
                """, new { Actor = actor, Customer = customer }));

            await using var runtimeConnection = new NpgsqlConnection(runtime);
            await runtimeConnection.OpenAsync();
            var denied = await Assert.ThrowsAsync<PostgresException>(() => runtimeConnection.ExecuteAsync("""
                UPDATE customer_identity.customer_owner_link_receipts
                SET display_name=display_name WHERE operation_id=@Operation;
                """, new { Operation = Guid.ParseExact(request.OperationId, "N") }));
            Assert.Equal("42501", denied.SqlState);
        }
        finally
        {
            var cleanup = new { Actor = actor, Customer = customer ?? "" };
            await owner.ExecuteAsync("DELETE FROM customer_identity.registration_events WHERE actor_id=@Actor;", cleanup);
            await owner.ExecuteAsync("DELETE FROM customer_identity.customer_owner_link_receipts WHERE actor_id=@Actor;", cleanup);
            await owner.ExecuteAsync("DELETE FROM customer_identity.customer_profiles WHERE customer_id=@Customer;", cleanup);
            await owner.ExecuteAsync("DELETE FROM customer_identity.customers WHERE owner_actor_id=@Actor;", cleanup);
            await owner.ExecuteAsync("DELETE FROM customer_identity.persona_credentials WHERE actor_id=@Actor;", cleanup);
            await owner.ExecuteAsync("DELETE FROM customer_identity.tenant_principals WHERE actor_id=@Actor;", cleanup);
            await RemoveAdministratorAsync(owner, administrator);
        }
    }

    [Fact]
    public async Task ConcurrentAndCrossTenantLinksFailClosedWithoutDuplicateReceipts()
    {
        var t1Runtime = Connection("AM05_CI_T001_RUNTIME", "T001", owner: false);
        var t2Runtime = Connection("AM05_CI_T002_RUNTIME", "T002", owner: false);
        var settings = new Dictionary<string, string?>
        {
            ["Monergy:ExecutionZone"] = "CI_EPHEMERAL",
            ["Monergy:AccessIntegration:Enabled"] = "true",
            ["Monergy:AccessIntegration:CustomerIdentityDatabases:T001"] = t1Runtime,
            ["Monergy:AccessIntegration:CustomerIdentityDatabases:T002"] = t2Runtime,
        };
        await using var sessions = new PostgresTenantSessions(
            new ConfigurationBuilder().AddInMemoryCollection(settings).Build());
        var repository = new PostgresExistingCustomerLink(sessions);
        await using var t1Owner = new NpgsqlConnection(Connection("AM05_CI_T001_OWNER", "T001", owner: true));
        await using var t2Owner = new NpgsqlConnection(Connection("AM05_CI_T002_OWNER", "T002", owner: true));
        await t1Owner.OpenAsync();
        await t2Owner.OpenAsync();

        var id = Guid.NewGuid().ToString("N");
        var actor = "ci-" + id;
        var email = "physical-race-" + id + "@example.test";
        var administrator = "ci-" + Guid.NewGuid().ToString("N");
        var administratorEmail = "physical-race-admin-" + id + "@example.test";
        string? customer = null;
        try
        {
            await SeedAdministratorAsync(t1Owner, administrator, administratorEmail);
            await SeedAdministratorAsync(t2Owner, administrator, administratorEmail);
            var fixture = new { Actor = actor, Email = email, Password = new string('p', 72) };
            await t1Owner.ExecuteAsync("""
                INSERT INTO customer_identity.tenant_principals(actor_id,normalized_email)
                VALUES(@Actor,@Email);
                """, fixture);
            await t1Owner.ExecuteAsync("""
                INSERT INTO customer_identity.persona_credentials(actor_id,password_hash)
                VALUES(@Actor,@Password);
                """, fixture);

            var member = new EligibleCustomerMember(actor, email, 21);
            var requests = new[] {
                new ExistingCustomerLinkRequest(Guid.NewGuid().ToString("N"), actor, "Concurrent Customer"),
                new ExistingCustomerLinkRequest(Guid.NewGuid().ToString("N"), actor, "Concurrent Customer"),
            };
            var outcomes = await Task.WhenAll(requests.Select(async request =>
            {
                try
                {
                    return (Receipt: await repository.CreateAsync("T001", administrator, member, request, default),
                        Failure: (TenantBoundaryException?)null);
                }
                catch (TenantBoundaryException failure)
                {
                    return (Receipt: (ExistingCustomerLinkReceipt?)null, Failure: failure);
                }
            }));

            var accepted = Assert.Single(outcomes, item => item.Receipt is not null).Receipt!;
            customer = accepted.CustomerId;
            Assert.Equal(administrator, accepted.RecordedBy);
            var rejected = Assert.Single(outcomes, item => item.Failure is not null).Failure!;
            Assert.Equal("CUSTOMER_ALREADY_LINKED", rejected.Code);
            Assert.Equal(409, rejected.Status);
            Assert.Equal(1, await t1Owner.ExecuteScalarAsync<int>("""
                SELECT count(*) FROM customer_identity.customer_owner_link_receipts WHERE actor_id=@Actor;
                """, new { Actor = actor }));
            Assert.Equal(1, await t1Owner.ExecuteScalarAsync<int>("""
                SELECT count(*) FROM customer_identity.registration_events
                WHERE actor_id=@Actor AND action='ADMIN_EXISTING_CUSTOMER_LINKED';
                """, new { Actor = actor }));

            var crossTenant = await Assert.ThrowsAsync<TenantBoundaryException>(() => repository.CreateAsync(
                "T002", administrator, member, requests[0], default));
            Assert.Equal("CUSTOMER_IDENTITY_MISMATCH", crossTenant.Code);
            Assert.Equal(409, crossTenant.Status);
            Assert.Equal(0, await t2Owner.ExecuteScalarAsync<int>("""
                SELECT count(*) FROM customer_identity.customer_owner_link_receipts WHERE actor_id=@Actor;
                """, new { Actor = actor }));
        }
        finally
        {
            var cleanup = new { Actor = actor, Customer = customer ?? "" };
            await t1Owner.ExecuteAsync("DELETE FROM customer_identity.registration_events WHERE actor_id=@Actor;", cleanup);
            await t1Owner.ExecuteAsync("DELETE FROM customer_identity.customer_owner_link_receipts WHERE actor_id=@Actor;", cleanup);
            await t1Owner.ExecuteAsync("DELETE FROM customer_identity.customer_profiles WHERE customer_id=@Customer;", cleanup);
            await t1Owner.ExecuteAsync("DELETE FROM customer_identity.customers WHERE owner_actor_id=@Actor;", cleanup);
            await t1Owner.ExecuteAsync("DELETE FROM customer_identity.persona_credentials WHERE actor_id=@Actor;", cleanup);
            await t1Owner.ExecuteAsync("DELETE FROM customer_identity.tenant_principals WHERE actor_id=@Actor;", cleanup);
            await RemoveAdministratorAsync(t1Owner, administrator);
            await RemoveAdministratorAsync(t2Owner, administrator);
        }
    }

    private static Task<int> SeedAdministratorAsync(NpgsqlConnection owner, string actor, string email) =>
        owner.ExecuteAsync("""
            INSERT INTO customer_identity.tenant_principals(actor_id,normalized_email)
            VALUES(@Actor,@Email);
            """, new { Actor = actor, Email = email });

    private static Task<int> RemoveAdministratorAsync(NpgsqlConnection owner, string actor) =>
        owner.ExecuteAsync("DELETE FROM customer_identity.tenant_principals WHERE actor_id=@Actor;",
            new { Actor = actor });

    private static string Connection(string environmentName, string tenant, bool owner)
    {
        var configured = Environment.GetEnvironmentVariable(environmentName);
        if (!string.IsNullOrWhiteSpace(configured))
            return configured;
        var profilePath = Environment.GetEnvironmentVariable("MONERGY_UAT_PROFILE_PATH")
            ?? throw new InvalidOperationException(environmentName +
                " or MONERGY_UAT_PROFILE_PATH is required for isolated physical tests.");
        using var profile = JsonDocument.Parse(File.ReadAllText(profilePath));
        var row = profile.RootElement.GetProperty("databases").EnumerateArray().Single(item =>
            item.GetProperty("service").GetString() == "customer-identity" &&
            item.GetProperty("tenant").GetString() == tenant);
        var database = row.GetProperty("name").GetString()!;
        return new NpgsqlConnectionStringBuilder
        {
            Host = Environment.GetEnvironmentVariable("MONERGY_UAT_POSTGRES_HOST") ?? "postgres",
            Port = 5432,
            Database = database,
            Username = database + (owner ? "_owner" : "_runtime"),
            Password = row.GetProperty(owner ? "ownerPassword" : "runtimePassword").GetString(),
            SslMode = SslMode.Disable,
            Pooling = false,
        }.ConnectionString;
    }
}
