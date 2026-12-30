using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;

namespace Monergy.Platform;

public sealed record CustomerProspectRecipientEvidence(string TenantId, string ActorId, string CustomerId, Guid VerificationId, DateTimeOffset VerifiedAt, string VerificationKind);
public sealed record CustomerProspectEligible(string TenantId, string ActorId);

public sealed record CustomerOwnerContext(string TenantId, string CustomerId, string? OwnerActorId, long Version, bool Active);
public sealed record CustomerOwnerWorkspace(string TenantId, string CustomerId, string DisplayName,
    string? SecondaryLabel, string OwnerActorId, long Version, bool Active)
{
    [JsonRequired] public bool WorkspaceReady { get; init; } = true;
}
public sealed record CustomerWorkspaceSetupStatus(string TenantId, string ActorId, string CustomerId, bool Required,
    bool EmailVerified, bool ProfileReviewed, bool AgreementsPublished, bool AgreementsAccepted, bool Ready, string? Revision);
public sealed record CustomerOwnerSession(string TenantId, string ActorId, string AuthenticationContextId, long SubjectVersion, DateTimeOffset ExpiresAt);
public sealed record CustomerOwnerMembership(string TenantId, string ActorId, bool Active, long SubjectVersion, long PolicyVersion);
public sealed record CustomerDisplayLabel(string TenantId, string CustomerId, string DisplayName, long Version);
public sealed record CustomerOwnerRecipientLabel(string TenantId, string ActorId, string RecipientLabel);

// LOCAL/CI owner ports only. Workload tokens never come from request headers or
// leave their intended destination. Session validation retains C&I authority.
public sealed class CustomerOwnerClient : IDisposable
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    { RespectRequiredConstructorParameters = true, RespectNullableAnnotations = true };
    private readonly HttpClient client;
    private readonly Uri identity;
    private readonly Uri access;
    private readonly string contextToken;
    private readonly string? recipientLabelToken;
    private readonly string sessionToken;
    private readonly string membershipToken;
    private readonly bool ownsClient;

    public CustomerOwnerClient(IConfiguration configuration) : this(configuration,
        new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false })
        { Timeout = TimeSpan.FromSeconds(5), MaxResponseContentBufferSize = 16_384 }, true)
    { }

    public CustomerOwnerClient(IConfiguration configuration, HttpClient httpClient)
        : this(configuration, httpClient, false)
    { }

    private CustomerOwnerClient(IConfiguration configuration, HttpClient httpClient, bool ownsClient)
    {
        TenantAccessIntegration.EnsureAllowed(configuration);
        client = httpClient ?? throw new ArgumentNullException(nameof(httpClient));
        this.ownsClient = ownsClient;
        identity = TenantAccessIntegration.LoopbackRoot(TenantAccessIntegration.Required(configuration, "Monergy:AccessIntegration:CustomerIdentityUrl"));
        access = TenantAccessIntegration.LoopbackRoot(TenantAccessIntegration.Required(configuration, "Monergy:AccessIntegration:AccessManagementUrl"));
        contextToken = TenantAccessIntegration.Required(configuration, "Monergy:AccessIntegration:CustomerContextToken");
        recipientLabelToken = configuration["Monergy:AccessIntegration:RecipientLabelToken"];
        sessionToken = TenantAccessIntegration.Required(configuration, "Monergy:AccessIntegration:CustomerIdentityToken");
        membershipToken = TenantAccessIntegration.Required(configuration, "Monergy:AccessIntegration:MembershipToken");
        foreach (var token in new[] { contextToken, sessionToken, membershipToken }) TenantAccessIntegration.ValidateToken(token);
        if (!string.IsNullOrWhiteSpace(recipientLabelToken))
        {
            TenantAccessIntegration.ValidateToken(recipientLabelToken);
            if (recipientLabelToken == contextToken || recipientLabelToken == sessionToken ||
                recipientLabelToken == membershipToken)
                throw new InvalidOperationException("Recipient label lookup requires a distinct workload token.");
        }
        if (new[] { contextToken, sessionToken, membershipToken }.Distinct(StringComparer.Ordinal).Count() != 3)
            throw new InvalidOperationException("Owner ports require separate workload credentials.");
    }

    public async Task RequireProspectEligibleAsync(HttpContext http, string actor)
    {
        var (tenant, session) = TenantAccessClient.Headers(http);
        if (!TenantAccessClient.Identifier(actor, 128)) throw new TenantBoundaryException("INVALID_ACTOR", 400);
        var result = await SendAsync<CustomerProspectEligible>(identity,
            "internal/v1/prospect-eligible/" + Uri.EscapeDataString(actor), tenant, contextToken, new { },
            http.RequestAborted, session).ConfigureAwait(false);
        if (result.TenantId != tenant || result.ActorId != actor)
            throw new TenantBoundaryException("PROSPECT_IDENTITY_INVALID", 503);
    }

    public Task<CustomerProspectRecipientEvidence> ProspectRecipientAsync(string tenant, string actor,
        string customer, CancellationToken ct)
    {
        if (!TenantAccessClient.Identifier(actor, 128) || !TenantAccessClient.Identifier(customer, 128))
            throw new TenantBoundaryException("PROSPECT_IDENTITY_INVALID", 400);
        return SendAsync<CustomerProspectRecipientEvidence>(identity,
            "internal/v1/prospect-recipient/" + Uri.EscapeDataString(actor) + "/" + Uri.EscapeDataString(customer),
            tenant, contextToken, null, ct);
    }

    public async Task<CustomerOwnerContext> CustomerAsync(string tenant, string customer, CancellationToken ct)
    {
        if (!TenantAccessClient.Identifier(customer, 128)) throw new TenantBoundaryException("INVALID_CUSTOMER", 400);
        var value = await SendAsync<CustomerOwnerContext>(identity, "internal/v1/customer-context/" + Uri.EscapeDataString(customer),
            tenant, contextToken, null, ct).ConfigureAwait(false);
        if (value.TenantId != tenant || value.CustomerId != customer || value.Version < 1 || !value.Active)
            throw new TenantBoundaryException("CUSTOMER_UNAVAILABLE", 503);
        return value;
    }

    // C&I is authoritative for display names. This owner port is used only
    // after a current Access Management Advisor authorization decision.
    public async Task<CustomerDisplayLabel> CustomerLabelAsync(string tenant, string customer, CancellationToken ct)
    {
        if (!TenantAccessClient.Identifier(customer, 128))
            throw new TenantBoundaryException("INVALID_CUSTOMER", 400);
        var result = await SendAsync<CustomerDisplayLabel>(identity,
            "internal/v1/customer-display/" + Uri.EscapeDataString(customer),
            tenant, contextToken, null, ct).ConfigureAwait(false);
        if (result.TenantId != tenant || result.CustomerId != customer ||
            result.Version < 1 || string.IsNullOrWhiteSpace(result.DisplayName) ||
            result.DisplayName.Length > 120 || result.DisplayName.Any(char.IsControl))
            throw new TenantBoundaryException("CUSTOMER_LABEL_INVALID", 503);
        return result;
    }

    public async Task<CustomerOwnerWorkspace?> OwnedCustomerAsync(string tenant, string actor, CancellationToken ct)
    {
        var value = await OwnedCustomerForSetupAsync(tenant, actor, ct).ConfigureAwait(false);
        if (value is { WorkspaceReady: false }) throw new TenantBoundaryException("CUSTOMER_SETUP_REQUIRED", 403);
        return value;
    }

    // Setup admission may read identity only; normal financial routes use the
    // ready-enforcing method above and never receive a bypass parameter.
    public async Task<CustomerOwnerWorkspace?> OwnedCustomerForSetupAsync(string tenant, string actor, CancellationToken ct)
    {
        if (!TenantAccessClient.Identifier(actor, 128)) throw new TenantBoundaryException("INVALID_ACTOR", 400);
        try
        {
            var value = await SendAsync<CustomerOwnerWorkspace>(identity,
                "internal/v1/customer-owner/" + Uri.EscapeDataString(actor), tenant, contextToken, null, ct).ConfigureAwait(false);
            if (value.TenantId != tenant || value.OwnerActorId != actor || value.Version < 1 || !value.Active ||
                !TenantAccessClient.Identifier(value.CustomerId, 128) || string.IsNullOrWhiteSpace(value.DisplayName))
                throw new TenantBoundaryException("CUSTOMER_OWNER_RESPONSE_INVALID", 503);
            return value;
        }
        catch (TenantBoundaryException failure) when (failure.Status == 404)
        {
            return null;
        }
    }

    public async Task<CustomerWorkspaceSetupStatus> WorkspaceSetupAsync(string tenant, string actor, string customer, CancellationToken ct)
    {
        if (!TenantAccessClient.Identifier(actor, 128) || !TenantAccessClient.Identifier(customer, 128))
            throw new TenantBoundaryException("INVALID_CUSTOMER_SETUP", 400);
        var status = await SendAsync<CustomerWorkspaceSetupStatus>(identity, "internal/v1/customer-workspace-setup/" + Uri.EscapeDataString(actor),
            tenant, contextToken, null, ct).ConfigureAwait(false);
        var complete = status.EmailVerified && status.ProfileReviewed && status.AgreementsPublished && status.AgreementsAccepted;
        if (status.TenantId != tenant || status.ActorId != actor || status.CustomerId != customer ||
            status.Ready != (!status.Required || complete) || status.AgreementsAccepted && !status.AgreementsPublished ||
            status.AgreementsPublished && (status.Revision is null || status.Revision.Length != 64 || status.Revision.Any(c => !char.IsAsciiHexDigitLower(c))) ||
            !status.AgreementsPublished && status.Revision is not null)
            throw new TenantBoundaryException("CUSTOMER_SETUP_RESPONSE_INVALID", 503);
        return status;
    }

    public async Task<CustomerOwnerSession> SessionAsync(HttpContext http)
    {
        var (tenant, session) = TenantAccessClient.Headers(http);
        var value = await SendAsync<CustomerOwnerSession>(identity, "internal/v1/tenant-sessions/validate", tenant, sessionToken,
            new { tenantId = tenant, authenticationContextId = session }, http.RequestAborted).ConfigureAwait(false);
        if (value.TenantId != tenant || value.AuthenticationContextId != session || value.SubjectVersion < 1 ||
            !TenantAccessClient.Identifier(value.ActorId, 128) || value.ExpiresAt <= DateTimeOffset.UtcNow)
            throw new TenantBoundaryException("TENANT_SESSION_INVALID", 401);
        return value;
    }

    public async Task<string?> RecipientLabelAsync(string tenant, string actor, CancellationToken ct)
    {
        if (!TenantAccessClient.Identifier(actor, 128)) throw new TenantBoundaryException("INVALID_ACTOR", 400);
        if (string.IsNullOrWhiteSpace(recipientLabelToken)) return null;
        try
        {
            var result = await SendAsync<CustomerOwnerRecipientLabel>(identity,
                "internal/v1/consent-recipient-label/" + Uri.EscapeDataString(actor),
                tenant, recipientLabelToken, null, ct).ConfigureAwait(false);
            if (result.TenantId != tenant || result.ActorId != actor ||
                string.IsNullOrWhiteSpace(result.RecipientLabel) || result.RecipientLabel.Length > 320)
                throw new TenantBoundaryException("RECIPIENT_LABEL_INVALID", 503);
            return result.RecipientLabel;
        }
        catch (TenantBoundaryException failure) when (failure.Status == 404)
        {
            return null;
        }
    }

    public async Task RequireActiveMemberAsync(string tenant, string actor, CancellationToken ct)
    {
        if (!TenantAccessClient.Identifier(actor, 128)) throw new TenantBoundaryException("INVALID_ACTOR", 400);
        var value = await SendAsync<CustomerOwnerMembership>(access, "internal/v1/access-subjects/" + Uri.EscapeDataString(actor),
            tenant, membershipToken, null, ct).ConfigureAwait(false);
        if (value.TenantId != tenant || value.ActorId != actor || !value.Active || value.SubjectVersion < 1 || value.PolicyVersion < 1)
            throw new TenantBoundaryException("MEMBERSHIP_REQUIRED", 409);
    }

    public async Task<CustomerOwnerRecipientLabel?> ResolveConsentRecipientAsync(string tenant, string email, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(recipientLabelToken)) throw new TenantBoundaryException("RECIPIENT_LOOKUP_UNAVAILABLE", 503);
        try
        {
            var result = await SendAsync<CustomerOwnerRecipientLabel>(identity,
                "internal/v1/consent-recipients/resolve", tenant, recipientLabelToken, new { email }, ct).ConfigureAwait(false);
            if (result.TenantId != tenant || !TenantAccessClient.Identifier(result.ActorId, 128) || result.RecipientLabel != email)
                throw new TenantBoundaryException("RECIPIENT_RESPONSE_INVALID", 503);
            return result;
        }
        catch (TenantBoundaryException failure) when (failure.Status == 404) { return null; }
    }

    private async Task<T> SendAsync<T>(Uri endpoint, string path, string tenant, string token, object? body, CancellationToken ct, string? session = null)
    {
        if (!TenantAccessClient.Identifier(tenant, 64)) throw new TenantBoundaryException("INVALID_TENANT", 400);
        try
        {
            using var request = new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post, new Uri(endpoint, path));
            request.Headers.Add("X-Monergy-Tenant", tenant); request.Headers.Add("X-Monergy-Owner-Token", token);
            if (session is not null) request.Headers.Add("X-Monergy-Session", session);
            if (body is not null) request.Content = JsonContent.Create(body);
            using var response = await client.SendAsync(request, ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode) throw new TenantBoundaryException("CUSTOMER_OWNER_UNAVAILABLE",
                response.StatusCode == HttpStatusCode.Unauthorized ? 401 : response.StatusCode == HttpStatusCode.NotFound ? 404 : 503);
            return await response.Content.ReadFromJsonAsync<T>(Json, ct).ConfigureAwait(false)
                ?? throw new TenantBoundaryException("CUSTOMER_OWNER_RESPONSE_INVALID", 503);
        }
        catch (Exception error) when (error is HttpRequestException or JsonException or NotSupportedException)
        { throw new TenantBoundaryException("CUSTOMER_OWNER_UNAVAILABLE", 503); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        { throw new TenantBoundaryException("CUSTOMER_OWNER_UNAVAILABLE", 503); }
    }

    public void Dispose()
    {
        if (ownsClient) client.Dispose();
    }
}
