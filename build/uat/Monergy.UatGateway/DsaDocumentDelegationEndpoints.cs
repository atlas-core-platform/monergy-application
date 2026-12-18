using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Monergy.Contracts;
using Monergy.Platform;

namespace Monergy.UatGateway;

public sealed record DsaDocumentDelegationChange(string OperationId, long ExpectedVersion, DateTimeOffset ExpiresAt);
public sealed record DsaDocumentDelegationRevocation(string OperationId, long ExpectedVersion);
public sealed record DsaDocumentCaseContext(string TenantId, string CaseId, string CustomerId,
    string CustomerActorId, string DsaActorId, int CaseVersion, long PolicyVersion, long SubjectVersion);
public sealed record DsaConsentGrant(string Id, string CustomerId, string ActorId, string Purpose,
    string[] CapabilityIds, DateTimeOffset ExpiresAt, DateTimeOffset? RevokedAt);
public sealed record DsaConsentOverview(long Version, IReadOnlyList<DsaConsentGrant> Items);
public sealed record DsaConsentReceipt(string Id, string CustomerId, string ActorId, string Operation,
    long Version, string EvidenceReference);
public sealed record DsaConsentGrantWrite(string RequestId, long ExpectedVersion, string CustomerId,
    string ActorId, string Purpose, string[] CapabilityIds, DateTimeOffset ExpiresAt);
public sealed record DsaConsentRevocationWrite(string RequestId, long ExpectedVersion);
public sealed record DsaConsentEvaluationWrite(string CapabilityId, string Purpose);
public sealed record DsaConsentDecision(string TenantId, string ActorId, string CustomerId,
    string CapabilityId, string Purpose, bool Allowed, string Reason, long Version,
    DateTimeOffset EvaluatedAt, DateTimeOffset? ExpiresAt);
public sealed record DsaDocumentDelegationView(string TenantId, string CaseId, string CustomerId,
    string DsaActorId, string Status, long ConsentVersion, string? GrantId, DateTimeOffset? ExpiresAt);
public sealed record DsaDocumentUploadReceipt(string TenantId, string CaseId, string CustomerId,
    string SubmittedByActorId, string OperationId, string DocumentId, string DocumentVersionId,
    string EvidenceId, int Version, string OriginalFileName, string ContentType, long ContentLength,
    string ContentSha256, DateTimeOffset AcceptedAt, string ProcessingStatus, string DataDurability);

public static class DsaDocumentDelegationEndpoints
{
    private const string Capability = "evidence.document.upload";
    private const string CaseCapability = "application-case.case.accept";
    private const string PurposePrefix = "dsa-document-submission:";

    public static void AddDsaDocumentDelegation(this WebApplicationBuilder builder)
    {
        builder.Services.AddSingleton<DsaDocumentCaseClient>();
        builder.Services.AddSingleton<DsaDocumentConsentClient>();
    }

    public static void MapDsaDocumentDelegation(this WebApplication app)
    {
        app.MapGet("/product-api/v1/dsa-document-delegations/{caseId}", async (
            string caseId, HttpContext http, CustomerOwnerClient owners,
            DsaDocumentCaseClient cases, DsaDocumentConsentClient consents) =>
        {
            Id(caseId, 64, "CASE_ID_INVALID");
            var session = await owners.SessionAsync(http).ConfigureAwait(false);
            var customer = await owners.OwnedCustomerAsync(
                session.TenantId, session.ActorId, http.RequestAborted).ConfigureAwait(false)
                ?? throw new TenantBoundaryException("PRODUCT_CUSTOMER_REQUIRED", 403);
            var context = await cases.CustomerAsync(
                session.TenantId, session.AuthenticationContextId, caseId, http.RequestAborted).ConfigureAwait(false);
            Bound(context, session.TenantId, customer.CustomerId, caseId, session.ActorId, false);
            var overview = await consents.ListAsync(session.TenantId, session.AuthenticationContextId,
                customer.CustomerId, http.RequestAborted).ConfigureAwait(false);
            return Results.Ok(View(context, overview));
        });

        app.MapPost("/product-api/v1/dsa-document-delegations/{caseId}", async (
            string caseId, DsaDocumentDelegationChange change, HttpContext http,
            CustomerOwnerClient owners, DsaDocumentCaseClient cases, DsaDocumentConsentClient consents) =>
        {
            Id(caseId, 64, "CASE_ID_INVALID"); Operation(change.OperationId);
            if (change.ExpectedVersion < 1) throw new TenantBoundaryException("CONSENT_VERSION_INVALID", 400);
            var session = await owners.SessionAsync(http).ConfigureAwait(false);
            var customer = await owners.OwnedCustomerAsync(
                session.TenantId, session.ActorId, http.RequestAborted).ConfigureAwait(false)
                ?? throw new TenantBoundaryException("PRODUCT_CUSTOMER_REQUIRED", 403);
            var context = await cases.CustomerAsync(
                session.TenantId, session.AuthenticationContextId, caseId, http.RequestAborted).ConfigureAwait(false);
            Bound(context, session.TenantId, customer.CustomerId, caseId, session.ActorId, false);
            var receipt = await consents.GrantAsync(session.TenantId, session.AuthenticationContextId,
                customer.CustomerId, new DsaConsentGrantWrite(change.OperationId, change.ExpectedVersion, customer.CustomerId,
                    context.DsaActorId, Purpose(caseId), [Capability], change.ExpiresAt),
                http.RequestAborted).ConfigureAwait(false);
            return Results.Ok(receipt);
        });

        app.MapDelete("/product-api/v1/dsa-document-delegations/{caseId}/grants/{grantId}", async (
            string caseId, string grantId, [FromBody] DsaDocumentDelegationRevocation change, HttpContext http,
            CustomerOwnerClient owners, DsaDocumentCaseClient cases, DsaDocumentConsentClient consents) =>
        {
            Id(caseId, 64, "CASE_ID_INVALID"); Id(grantId, 128, "CONSENT_GRANT_INVALID");
            Operation(change.OperationId);
            if (change.ExpectedVersion < 1) throw new TenantBoundaryException("CONSENT_VERSION_INVALID", 400);
            var session = await owners.SessionAsync(http).ConfigureAwait(false);
            var customer = await owners.OwnedCustomerAsync(
                session.TenantId, session.ActorId, http.RequestAborted).ConfigureAwait(false)
                ?? throw new TenantBoundaryException("PRODUCT_CUSTOMER_REQUIRED", 403);
            var context = await cases.CustomerAsync(
                session.TenantId, session.AuthenticationContextId, caseId, http.RequestAborted).ConfigureAwait(false);
            Bound(context, session.TenantId, customer.CustomerId, caseId, session.ActorId, false);
            var overview = await consents.ListAsync(session.TenantId, session.AuthenticationContextId,
                customer.CustomerId, http.RequestAborted).ConfigureAwait(false);
            if (!overview.Items.Any(item => item.Id == grantId && item.ActorId == context.DsaActorId &&
                    item.Purpose == Purpose(caseId) && item.CapabilityIds.SequenceEqual([Capability])))
                throw new TenantBoundaryException("CONSENT_GRANT_NOT_FOUND", 404);
            return Results.Ok(await consents.RevokeAsync(session.TenantId, session.AuthenticationContextId,
                customer.CustomerId, grantId, new DsaConsentRevocationWrite(change.OperationId, change.ExpectedVersion),
                http.RequestAborted).ConfigureAwait(false));
        });

        app.MapPost("/product-api/v1/dsa-document-delegations/{caseId}/evidence", async (
            string caseId, ProductEvidenceSubmission submission, HttpContext http,
            CustomerOwnerClient owners, TenantAccessClient access, DsaDocumentCaseClient cases,
            DsaDocumentConsentClient consents, ProductEvidenceClient evidence) =>
        {
            Id(caseId, 64, "CASE_ID_INVALID"); Validate(submission);
            var session = await owners.SessionAsync(http).ConfigureAwait(false);
            var authority = await access.EvaluateAsync(http,
                new(CaseCapability, null, null)).ConfigureAwait(false);
            if (authority is not { Outcome: "Allow" } || authority.ActorId != session.ActorId ||
                authority.SubjectVersion != session.SubjectVersion)
                throw new TenantBoundaryException("DSA_CASE_ACCESS_REQUIRED", 403);
            var context = await cases.DsaAsync(session.TenantId, session.AuthenticationContextId,
                caseId, http.RequestAborted).ConfigureAwait(false);
            Bound(context, session.TenantId, null, caseId, session.ActorId, true);
            var consent = await consents.EvaluateAsync(session.TenantId, session.AuthenticationContextId,
                context.CustomerId, new DsaConsentEvaluationWrite(Capability, Purpose(caseId)), http.RequestAborted).ConfigureAwait(false);
            RequireConsent(consent, context, session.ActorId, caseId);

            byte[] content;
            try { content = Convert.FromBase64String(submission.ContentBase64); }
            catch (FormatException) { throw new TenantBoundaryException("EVIDENCE_CONTENT_INVALID", 400); }
            if (content.Length is < 1 or > 1_048_576)
                throw new TenantBoundaryException("EVIDENCE_CONTENT_SIZE_INVALID", 400);
            var staged = await evidence.StageAsync(submission.OperationId, submission.ContentBase64,
                submission.ContentType, http.RequestAborted).ConfigureAwait(false);

            var currentAuthority = await access.EvaluateAsync(http,
                new(CaseCapability, null, null)).ConfigureAwait(false);
            var currentContext = await cases.DsaAsync(session.TenantId, session.AuthenticationContextId,
                caseId, http.RequestAborted).ConfigureAwait(false);
            var currentConsent = await consents.EvaluateAsync(session.TenantId, session.AuthenticationContextId,
                context.CustomerId, new DsaConsentEvaluationWrite(Capability, Purpose(caseId)), http.RequestAborted).ConfigureAwait(false);
            if (currentAuthority is not { Outcome: "Allow" } || currentAuthority.ActorId != session.ActorId ||
                currentAuthority.SubjectVersion != authority.SubjectVersion ||
                currentAuthority.PolicyVersion != authority.PolicyVersion || currentContext != context ||
                currentConsent.Version != consent.Version)
                throw new TenantBoundaryException("DSA_DOCUMENT_AUTHORITY_CHANGED", 409);
            RequireConsent(currentConsent, currentContext, session.ActorId, caseId);

            var now = DateTimeOffset.UtcNow;
            var documentId = "document-" + submission.OperationId;
            var documentVersionId = "document-version-" + submission.OperationId;
            var evidenceId = "evidence-" + submission.OperationId;
            var request = new ContractRequest<CreateDocumentVersion>(Vs02ContractNames.CreateDocumentVersion,
                ContractGuard.CurrentVersion, "request-dsa-" + submission.OperationId,
                "correlation-dsa-" + submission.OperationId, null,
                new TrustedSecurityContext(new ActorContext(session.ActorId, "DsaCaseManager", now,
                    session.AuthenticationContextId), new WorkloadContext("customer-web", "local-uat-workspace:" + session.TenantId),
                    new AccessContext(Purpose(caseId), Purpose(caseId), currentAuthority.DecisionId, context.CustomerId)),
                submission.OperationId, new CreateDocumentVersion(documentId, documentVersionId, evidenceId,
                    context.CustomerId, "DSA case submission · " + caseId + " · " + session.ActorId,
                    submission.OriginalFileName, submission.ContentType, staged.Reference, staged.Sha256, now));
            var registration = await evidence.RegisterAsync(session.TenantId,
                session.AuthenticationContextId, request, http.RequestAborted, true).ConfigureAwait(false);
            if (registration.Outcome != ContractOutcome.Success || registration.Data is null)
                throw new TenantBoundaryException(registration.Error?.Code.ToUpperInvariant().Replace('.', '_')
                    ?? "EVIDENCE_REGISTRATION_FAILED", registration.Error?.Category switch
                    {
                        ContractErrorCategory.AccessDenied or ContractErrorCategory.AuthenticationRequired => 403,
                        ContractErrorCategory.Conflict => 409,
                        ContractErrorCategory.DependencyFailure or ContractErrorCategory.TemporarilyUnavailable => 503,
                        _ => 400,
                    });
            return Results.Ok(new DsaDocumentUploadReceipt(session.TenantId, caseId, context.CustomerId,
                session.ActorId, submission.OperationId, registration.Data.DocumentId,
                registration.Data.DocumentVersionId, registration.Data.EvidenceId, registration.Data.Version,
                submission.OriginalFileName, submission.ContentType, staged.ContentLength,
                registration.Data.ContentSha256, registration.Data.CreatedAt, "Not started", "Temporary data"));
        });
    }

    private static DsaDocumentDelegationView View(DsaDocumentCaseContext context, DsaConsentOverview overview)
    {
        var item = overview.Items.FirstOrDefault(value => value.ActorId == context.DsaActorId &&
            value.Purpose == Purpose(context.CaseId) && value.CapabilityIds.SequenceEqual([Capability]));
        var now = DateTimeOffset.UtcNow;
        var status = item is null ? "NotGranted" : item.RevokedAt is not null ? "Revoked" :
            item.ExpiresAt <= now ? "Expired" : "Granted";
        return new(context.TenantId, context.CaseId, context.CustomerId, context.DsaActorId,
            status, overview.Version, item?.Id, item?.ExpiresAt);
    }

    private static void Bound(DsaDocumentCaseContext context, string tenant, string? customer,
        string caseId, string actor, bool dsa)
    {
        if (context.TenantId != tenant || context.CaseId != caseId ||
            customer is not null && context.CustomerId != customer ||
            (dsa ? context.DsaActorId : context.CustomerActorId) != actor || context.CaseVersion < 2 ||
            context.PolicyVersion < 1 || context.SubjectVersion < 1)
            throw new TenantBoundaryException("CASE_OWNER_RESPONSE_INVALID", 503);
    }

    private static void RequireConsent(DsaConsentDecision decision, DsaDocumentCaseContext context,
        string actor, string caseId)
    {
        if (!decision.Allowed || decision.TenantId != context.TenantId ||
            decision.ActorId != actor || decision.CustomerId != context.CustomerId ||
            decision.CapabilityId != Capability || decision.Purpose != Purpose(caseId) ||
            decision.Version < 1 || decision.ExpiresAt is null || decision.ExpiresAt <= DateTimeOffset.UtcNow)
            throw new TenantBoundaryException("DSA_DOCUMENT_CONSENT_REQUIRED", 403);
    }

    private static string Purpose(string caseId) => PurposePrefix + caseId;
    private static void Id(string value, int maximum, string code)
    { if (!TenantAccessClient.Identifier(value, maximum)) throw new TenantBoundaryException(code, 400); }
    private static void Operation(string value)
    { if (value.Length != 32 || value.Any(character => !char.IsAsciiHexDigitLower(character))) throw new TenantBoundaryException("OPERATION_ID_INVALID", 400); }
    private static void Validate(ProductEvidenceSubmission value)
    {
        Operation(value.OperationId);
        if (string.IsNullOrWhiteSpace(value.OriginalFileName) || value.OriginalFileName.Length > 180 ||
            value.OriginalFileName.Contains('/') || value.OriginalFileName.Contains('\\') ||
            value.ContentType is not ("application/pdf" or "image/png" or "image/jpeg" or "text/plain" or "text/csv" or "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") ||
            string.IsNullOrWhiteSpace(value.ContentBase64) || value.ContentBase64.Length > 1_500_000)
            throw new TenantBoundaryException("EVIDENCE_SUBMISSION_INVALID", 400);
    }
}

public sealed class DsaDocumentCaseClient(IConfiguration configuration) : IDisposable
{
    private readonly HttpClient client = Client();
    private readonly Uri endpoint = TenantAccessIntegration.LoopbackRoot(
        TenantAccessIntegration.Required(configuration, "Monergy:DsaDelegation:ApplicationCaseUrl"));
    public Task<DsaDocumentCaseContext> CustomerAsync(string tenant, string session, string caseId, CancellationToken ct) =>
        GetAsync(tenant, session, "local/v1/cases/me/" + Uri.EscapeDataString(caseId) + "/document-delegation", ct);
    public Task<DsaDocumentCaseContext> DsaAsync(string tenant, string session, string caseId, CancellationToken ct) =>
        GetAsync(tenant, session, "local/v1/cases/work/" + Uri.EscapeDataString(caseId) + "/document-delegation", ct);
    private async Task<DsaDocumentCaseContext> GetAsync(string tenant, string session, string path, CancellationToken ct)
    {
        using var request = Request(HttpMethod.Get, tenant, session, path);
        using var response = await SendAsync(request, ct).ConfigureAwait(false);
        return await ReadAsync<DsaDocumentCaseContext>(response, ct).ConfigureAwait(false);
    }
    private HttpRequestMessage Request(HttpMethod method, string tenant, string session, string path)
    { var request = new HttpRequestMessage(method, new Uri(endpoint, path)); request.Headers.Add("X-Monergy-Tenant", tenant); request.Headers.Add("X-Monergy-Session", session); return request; }
    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    { try { var response = await client.SendAsync(request, ct).ConfigureAwait(false); if (!response.IsSuccessStatusCode) { var status = (int)response.StatusCode; response.Dispose(); throw new TenantBoundaryException(status is 401 or 403 or 404 or 409 ? "DSA_DOCUMENT_CASE_REQUIRED" : "CASE_OWNER_UNAVAILABLE", status is 401 or 403 or 404 or 409 ? status : 503); } return response; } catch (HttpRequestException) { throw new TenantBoundaryException("CASE_OWNER_UNAVAILABLE", 503); } }
    private static async Task<T> ReadAsync<T>(HttpResponseMessage response, CancellationToken ct)
    { try { return await response.Content.ReadFromJsonAsync<T>(cancellationToken: ct).ConfigureAwait(false) ?? throw new TenantBoundaryException("CASE_OWNER_RESPONSE_INVALID", 503); } catch (JsonException) { throw new TenantBoundaryException("CASE_OWNER_RESPONSE_INVALID", 503); } }
    private static HttpClient Client() => new(new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false }) { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 65_536 };
    public void Dispose() => client.Dispose();
}

public sealed class DsaDocumentConsentClient(IConfiguration configuration) : IDisposable
{
    private readonly HttpClient client = Client();
    private readonly Uri endpoint = TenantAccessIntegration.LoopbackRoot(
        TenantAccessIntegration.Required(configuration, "Monergy:DsaDelegation:ConsentUrl"));
    public Task<DsaConsentOverview> ListAsync(string tenant, string session, string customer, CancellationToken ct) =>
        SendAsync<DsaConsentOverview>(HttpMethod.Get, tenant, session,
            "local/v1/consents/customers/" + Uri.EscapeDataString(customer), null, ct);
    public Task<DsaConsentReceipt> GrantAsync(string tenant, string session, string customer, object body, CancellationToken ct) =>
        SendAsync<DsaConsentReceipt>(HttpMethod.Post, tenant, session,
            "local/v1/consents/customers/" + Uri.EscapeDataString(customer) + "/grants", body, ct);
    public Task<DsaConsentReceipt> RevokeAsync(string tenant, string session, string customer, string grant, object body, CancellationToken ct) =>
        SendAsync<DsaConsentReceipt>(HttpMethod.Delete, tenant, session,
            "local/v1/consents/customers/" + Uri.EscapeDataString(customer) + "/grants/" + Uri.EscapeDataString(grant), body, ct);
    public Task<DsaConsentDecision> EvaluateAsync(string tenant, string session, string customer, object body, CancellationToken ct) =>
        SendAsync<DsaConsentDecision>(HttpMethod.Post, tenant, session,
            "local/v1/consents/customers/" + Uri.EscapeDataString(customer) + "/delegated-evaluation", body, ct);
    private async Task<T> SendAsync<T>(HttpMethod method, string tenant, string session, string path, object? body, CancellationToken ct)
    {
        using var request = new HttpRequestMessage(method, new Uri(endpoint, path));
        request.Headers.Add("X-Monergy-Tenant", tenant); request.Headers.Add("X-Monergy-Session", session);
        if (body is not null) request.Content = JsonContent.Create(body);
        try
        {
            using var response = await client.SendAsync(request, ct).ConfigureAwait(false);
            if (!response.IsSuccessStatusCode)
            {
                var status = (int)response.StatusCode;
                throw new TenantBoundaryException(status is 400 or 401 or 403 or 404 or 409 ? "DSA_DOCUMENT_CONSENT_DENIED" : "CONSENT_OWNER_UNAVAILABLE", status is 400 or 401 or 403 or 404 or 409 ? status : 503);
            }
            try { return await response.Content.ReadFromJsonAsync<T>(cancellationToken: ct).ConfigureAwait(false) ?? throw new TenantBoundaryException("CONSENT_OWNER_RESPONSE_INVALID", 503); }
            catch (JsonException) { throw new TenantBoundaryException("CONSENT_OWNER_RESPONSE_INVALID", 503); }
        }
        catch (HttpRequestException) { throw new TenantBoundaryException("CONSENT_OWNER_UNAVAILABLE", 503); }
    }
    private static HttpClient Client() => new(new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false }) { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 131_072 };
    public void Dispose() => client.Dispose();
}
