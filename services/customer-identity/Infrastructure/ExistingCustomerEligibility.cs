using System.Net.Http.Json;
using System.Text.Json;
using Monergy.Platform;
using Monergy.Services.CustomerIdentity.Application;

namespace Monergy.Services.CustomerIdentity.Infrastructure;

// Verifies the assigned Customer role from the Access Management owner.
// Tenant, session and acting administrator are trusted from the caller's
// current authorization context; a browser-supplied role is never accepted.
public sealed class ExistingCustomerEligibility : IExistingCustomerEligibility, IDisposable
{
    private readonly HttpClient client;
    private readonly string token;
    public ExistingCustomerEligibility(IConfiguration configuration) : this(configuration,
        new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false }))
    { }

    // Inject a transport in contract tests; production uses a non-redirecting
    // loopback-only socket client without browser-controlled destinations.
    public ExistingCustomerEligibility(IConfiguration configuration, HttpClient transport)
    {
        TenantAccessIntegration.EnsureAllowed(configuration);
        client = transport;
        token = TenantAccessIntegration.Required(configuration, "Monergy:AccessIntegration:MembershipToken");
        TenantAccessIntegration.ValidateToken(token);
        client.Timeout = TimeSpan.FromSeconds(5);
        client.MaxResponseContentBufferSize = 65_536;
        client.BaseAddress = TenantAccessIntegration.LoopbackRoot(
            configuration["Monergy:AccessIntegration:AccessManagementUrl"]
                ?? "http://127.0.0.1:5088/");
    }

    public async Task<EligibleCustomerMember> RequireAsync(
        HttpContext http, TenantAdminContext admin, string actorId, CancellationToken ct)
    {
        var (tenant, session) = TenantAccessClient.Headers(http);
        if (admin.TenantId != tenant || !TenantAccessClient.Identifier(actorId, 128))
            throw new TenantBoundaryException("CUSTOMER_MEMBER_INVALID", 400);

        string? customerRoleId = null;
        await foreach (var role in Pages("roles", tenant, session, admin.PolicyVersion, ct))
        {
            if (role.GetProperty("code").GetString() != "customer") continue;
            if (customerRoleId is not null)
                throw new TenantBoundaryException("CUSTOMER_ROLE_AMBIGUOUS", 503);
            customerRoleId = role.GetProperty("id").GetString();
        }
        if (!TenantAccessClient.Identifier(customerRoleId, 128))
            throw new TenantBoundaryException("CUSTOMER_ROLE_NOT_CONFIGURED", 409);

        await foreach (var member in Pages("members", tenant, session, admin.PolicyVersion, ct))
        {
            if (member.GetProperty("actorId").GetString() != actorId) continue;
            var status = member.GetProperty("status").GetString();
            var role = member.GetProperty("businessRoleId").GetString();
            var tenantAdmin = member.GetProperty("tenantAdmin").GetBoolean();
            var email = member.GetProperty("normalizedEmail").GetString();
            if (status != "Active" || tenantAdmin || role != customerRoleId ||
                string.IsNullOrWhiteSpace(email) || email.Length > 320 ||
                !string.Equals(email, email.Trim(), StringComparison.Ordinal) ||
                email.Any(c => char.ToLowerInvariant(c) != c) || email.Any(char.IsControl))
                throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_REQUIRED", 409);
            return new EligibleCustomerMember(actorId, email, admin.PolicyVersion);
        }
        throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_REQUIRED", 409);
    }

    private async IAsyncEnumerable<JsonElement> Pages(string entity, string tenant,
        string session, long expectedVersion,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken ct)
    {
        string? cursor = null;
        // Strict bound: deny rather than authorize from a truncated directory.
        for (var page = 0; page < 100; page++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get,
                $"v1/administration/{entity}?limit=100" +
                (cursor is null ? "" : "&after=" + Uri.EscapeDataString(cursor)));
            request.Headers.Add("X-Monergy-Tenant", tenant);
            request.Headers.Add("X-Monergy-Session", session);
            request.Headers.Add("X-Monergy-Owner-Token", token);
            using var response = await client.SendAsync(request, ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
                throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_UNAVAILABLE", 503);
            using var json = await response.Content.ReadFromJsonAsync<JsonDocument>(cancellationToken: ct)
                ?? throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_UNAVAILABLE", 503);
            var root = json.RootElement;
            if (root.GetProperty("policyVersion").GetInt64() != expectedVersion)
                throw new TenantBoundaryException("CUSTOMER_POLICY_CHANGED", 409);
            var items = root.GetProperty("items");
            if (items.ValueKind != JsonValueKind.Array || items.GetArrayLength() > 100)
                throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_UNAVAILABLE", 503);
            foreach (var item in items.EnumerateArray())
                yield return item.Clone();
            var next = root.GetProperty("nextCursor");
            if (next.ValueKind == JsonValueKind.Null) yield break;
            var nextValue = next.GetString();
            if (!TenantAccessClient.Identifier(nextValue, 128) || nextValue == cursor ||
                items.GetArrayLength() != 100)
                throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_UNAVAILABLE", 503);
            cursor = nextValue;
        }
        throw new TenantBoundaryException("CUSTOMER_MEMBERSHIP_UNAVAILABLE", 503);
    }

    public void Dispose() => client.Dispose();
}
