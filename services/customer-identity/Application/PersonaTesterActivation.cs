using System.Security.Cryptography;
using Monergy.Contracts;

namespace Monergy.Services.CustomerIdentity.Application;

public sealed record PersonaTesterWelcomeRequest(string TenantId, string Email, string ReturnPath, string RequestId);
public sealed record PersonaTesterActivationConfirm(string TenantId, string Ticket, string Password);
public sealed record PersonaTesterRecoveryConfirm(string TenantId, string Ticket, string NewPassword,
    string OperationId);

public sealed class PersonaTesterActivationOptions
{
    private readonly byte[] accessKey;

    private PersonaTesterActivationOptions(byte[] accessKey) => this.accessKey = accessKey;

    public static PersonaTesterActivationOptions Read(IConfiguration configuration, bool isDevelopment)
    {
        if (!isDevelopment)
            throw new InvalidOperationException("Tester activation is Development-only.");
        var encoded = configuration["Monergy:PersonaCredentials:TesterActivation:AccessSecret"] ?? "";
        byte[] key;
        try { key = Convert.FromBase64String(encoded); }
        catch (FormatException) { throw new InvalidOperationException("Tester activation requires a base64 32-byte access secret."); }
        if (key.Length != 32)
            throw new InvalidOperationException("Tester activation requires a base64 32-byte access secret.");
        return new(key);
    }

    public bool Authorize(string supplied)
    {
        byte[] candidate;
        try { candidate = Convert.FromBase64String(supplied); }
        catch (FormatException) { return false; }
        try { return candidate.Length == accessKey.Length && CryptographicOperations.FixedTimeEquals(candidate, accessKey); }
        finally { CryptographicOperations.ZeroMemory(candidate); }
    }
}

// This owner is registered only in Development when the explicit tester switch
// is enabled. It activates a pre-provisioned C&I identity; it cannot create a
// principal, select a role or tenant, or issue a signed-in session.
public sealed class PersonaTesterActivation(
    IPersonaCredentialRepository repository,
    CustomerEmailCodeProtector protector,
    CustomerPasswordPolicy passwords,
    TimeProvider clock)
{
    private static readonly HashSet<string> ReturnPaths =
        ["/", "/access", "/advisor", "/dsa", "/lender", "/financial-professional", "/property-valuer", "/legal-advisor", "/operations-support"];

    public async Task<object> CreateWelcomeLinkAsync(PersonaTesterWelcomeRequest request, CancellationToken ct)
    {
        TenantAccessProtocol.Identifier(request.TenantId, 64);
        var email = CustomerEmailAccess.NormalizeEmail(request.Email);
        ValidateRequest(request);
        // The request ID is not a bearer secret. It is combined with the
        // owner-side key, tenant and recipient to derive a stable retry ticket
        // without storing the raw ticket or reply in PostgreSQL.
        var ticket = protector.DeriveTesterTicket(request.TenantId, email, request.RequestId);
        var hash = CustomerEmailCodeProtector.ChallengeHash(ticket);
        var now = clock.GetUtcNow();
        var expiresAt = await repository.QueueTesterAsync(request.TenantId, new(
            "persona-activation", email, hash,
            protector.Verifier(request.TenantId + ":persona-activation", ticket, ticket),
            [], now), ct).ConfigureAwait(false);
        if (expiresAt is null)
            throw new TenantAccessException("WELCOME_LINK_NOT_AVAILABLE", 409);
        var path = "/welcome#tenant=" + Uri.EscapeDataString(request.TenantId) +
            "&ticket=" + ticket + "&return=" + Uri.EscapeDataString(request.ReturnPath);
        return new { welcomePath = path, expiresAt = expiresAt.Value };
    }

    public async Task<object> CreateRecoveryLinkAsync(PersonaTesterWelcomeRequest request, CancellationToken ct)
    {
        TenantAccessProtocol.Identifier(request.TenantId, 64);
        var email = CustomerEmailAccess.NormalizeEmail(request.Email);
        ValidateRequest(request);
        var ticket = protector.DeriveTesterTicket(request.TenantId, email, "recovery\n" + request.RequestId);
        var hash = CustomerEmailCodeProtector.ChallengeHash(ticket);
        var now = clock.GetUtcNow();
        var expiresAt = await repository.QueueTesterRecoveryAsync(request.TenantId, new(
            "persona-recovery", email, hash,
            protector.Verifier(request.TenantId + ":persona-recovery", ticket, ticket),
            [], now), ct).ConfigureAwait(false);
        if (expiresAt is null)
            throw new TenantAccessException("RECOVERY_LINK_NOT_AVAILABLE", 409);
        var path = "/welcome#tenant=" + Uri.EscapeDataString(request.TenantId) +
            "&ticket=" + ticket + "&return=" + Uri.EscapeDataString(request.ReturnPath) + "&mode=recovery";
        return new { welcomePath = path, expiresAt = expiresAt.Value };
    }

    public async Task<object> ActivateAsync(PersonaTesterActivationConfirm request, CancellationToken ct)
    {
        TenantAccessProtocol.Identifier(request.TenantId, 64);
        if (request.Ticket.Length != 64 || request.Ticket.Any(static value => !Uri.IsHexDigit(value)))
            throw new TenantAccessException("WELCOME_LINK_INVALID", 401);
        var passwordHash = passwords.Hash(request.Password);
        var actor = await repository.ActivateAsync(request.TenantId,
            CustomerEmailCodeProtector.ChallengeHash(request.Ticket),
            protector.Verifier(request.TenantId + ":persona-activation", request.Ticket, request.Ticket),
            passwordHash, ct, localTester: true).ConfigureAwait(false);
        if (actor is null) throw new TenantAccessException("WELCOME_LINK_INVALID", 401);
        return new { activated = true };
    }

    public async Task<object> RecoverAsync(PersonaTesterRecoveryConfirm request, CancellationToken ct)
    {
        TenantAccessProtocol.Identifier(request.TenantId, 64);
        if (request.Ticket.Length != 64 || request.Ticket.Any(static value => !Uri.IsHexDigit(value)))
            throw new TenantAccessException("RECOVERY_LINK_INVALID", 401);
        PersonaCredentialAccess.ValidateRecoveryOperation(request.OperationId);
        var passwordHash = passwords.Hash(request.NewPassword);
        var recovered = await repository.RecoverAsync(request.TenantId,
            CustomerEmailCodeProtector.ChallengeHash(request.Ticket),
            protector.Verifier(request.TenantId + ":persona-recovery", request.Ticket, request.Ticket),
            passwordHash, request.OperationId,
            protector.Verifier(request.TenantId + ":persona-recovery-result", request.OperationId,
                request.NewPassword), ct).ConfigureAwait(false);
        if (!recovered) throw new TenantAccessException("RECOVERY_LINK_INVALID", 401);
        return new { recovered = true };
    }

    private static void ValidateRequest(PersonaTesterWelcomeRequest request)
    {
        if (!ReturnPaths.Contains(request.ReturnPath))
            throw new TenantAccessException("WELCOME_DESTINATION_INVALID", 400);
        if (request.RequestId is null || request.RequestId.Length != 32 ||
            request.RequestId.Any(static value => !char.IsAsciiHexDigitLower(value)))
            throw new TenantAccessException("WELCOME_REQUEST_ID_INVALID", 400);
    }
}
