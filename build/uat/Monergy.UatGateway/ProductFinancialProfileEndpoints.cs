using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Monergy.Contracts;
using Monergy.Platform;

namespace Monergy.UatGateway;

public sealed record ProductAssetTypeSelection(string SourceFactId, string AssetType);

public sealed record ProductSalaryReviewSelection(string SourceFactId, string Currency, decimal? Amount, bool Confirmed);

public sealed record ProductFinancialPromotionRequest(
    string OperationId,
    IReadOnlyList<string> SourceFactIds,
    IReadOnlyList<ProductAssetTypeSelection>? AssetTypes = null,
    IReadOnlyList<ProductSalaryReviewSelection>? SalaryReviews = null);

public sealed record ProductFinancialSourceView(
    string SourceName,
    string DocumentVersion,
    DateTimeOffset RecordedAt,
    string TechnicalSourceFactId,
    string TechnicalProvenanceId);

public sealed record ProductFinancialFactView(
    string FinancialFactId,
    string FactType,
    string Label,
    decimal Value,
    string Currency,
    DateOnly EffectiveDate,
    int Revision,
    ProductFinancialSourceView Source,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? AssetType = null);

public sealed record ProductFinancialProfileView(
    string FinancialProfileId,
    int Revision,
    DateTimeOffset? UpdatedAt,
    IReadOnlyList<ProductFinancialFactView> Facts,
    string DataDurability);

public sealed record ProductFinancialPromotionResult(
    ProductFinancialProfileView Profile,
    int Confirmed);

public sealed record ProductFinancialFactDetailView(
    ProductFinancialFactView Current,
    IReadOnlyList<ProductFinancialFactView> History);

public static class ProductFinancialProfileEndpoints
{
    private static readonly HashSet<string> SupportedFactTypes = new(StringComparer.Ordinal)
    { "INCOME", "EXPENSE", "LOAN", "ASSET", "BANK_ACCOUNT", "INVESTMENT", "INSURANCE", "TAX" };

    public static void AddProductFinancialProfile(this WebApplicationBuilder builder)
    {
        if (!builder.Configuration.GetValue<bool>("Monergy:Product:Enabled")) return;
        builder.Services.AddSingleton<ProductFinancialProfileClient>();
    }

    public static void MapProductFinancialProfile(this WebApplication app)
    {
        if (!app.Configuration.GetValue<bool>("Monergy:Product:Enabled")) return;

        // Advisor-specific read path. Never substitute the customer's owner
        // identity, infer assignment from a name, or reuse the self-owned route.
        app.MapGet("/product-api/v1/advisor/customers/{customerId}/financial-profile", (
            string customerId, HttpContext http, CustomerOwnerClient owners,
            TenantAccessClient access, ProductFinancialProfileClient financial,
            ProductEvidenceClient evidence) => InvokeAsync(async () =>
        {
            if (!TenantAccessClient.Identifier(customerId, 128))
                throw new TenantBoundaryException("INVALID_CUSTOMER", 400);
            var session = await owners.SessionAsync(http).ConfigureAwait(false);
            var advisor = await access.RequireAdvisorAsync(http).ConfigureAwait(false);
            if (advisor.TenantId != session.TenantId || advisor.ActorId != session.ActorId ||
                advisor.SubjectVersion != session.SubjectVersion)
                throw new TenantBoundaryException("ADVISOR_CONTEXT_CHANGED", 403);

            async Task<CustomerAccessDecision> RequireDelegatedAsync(string capability)
            {
                var decision = await access.EvaluateCustomerAsync(http, capability, customerId).ConfigureAwait(false);
                if (decision is not { Outcome: "Allow", AccessBasis: "Advisor", ConsentVersion: > 0 } ||
                    decision.PolicyVersion != advisor.PolicyVersion ||
                    decision.SubjectVersion != advisor.SubjectVersion)
                    throw new TenantBoundaryException("ADVISOR_CUSTOMER_ACCESS_DENIED", 403);
                return decision;
            }

            var read = await RequireDelegatedAsync("financial-profile.profile.read").ConfigureAwait(false);
            var evidenceRead = await RequireDelegatedAsync("evidence.document.read").ConfigureAwait(false);
            if (read.CustomerVersion != evidenceRead.CustomerVersion ||
                read.ConsentVersion != evidenceRead.ConsentVersion)
                throw new TenantBoundaryException("ADVISOR_ACCESS_CHANGED", 409);
            var owner = await owners.CustomerAsync(session.TenantId, customerId, http.RequestAborted).ConfigureAwait(false);
            if (owner.OwnerActorId == session.ActorId || owner.Version != read.CustomerVersion)
                throw new TenantBoundaryException("ADVISOR_CUSTOMER_ACCESS_DENIED", 403);

            var profile = await ReadProductProfileAsync(
                http, session, customerId, read, access, financial, evidence).ConfigureAwait(false);

            // A revocation during an owner read cannot become a stale Allow.
            var advisorNow = await access.RequireAdvisorAsync(http).ConfigureAwait(false);
            var ownerNow = await owners.CustomerAsync(session.TenantId, customerId, http.RequestAborted).ConfigureAwait(false);
            var readNow = await access.EvaluateCustomerAsync(http,
                "financial-profile.profile.read", customerId).ConfigureAwait(false);
            var evidenceNow = await access.EvaluateCustomerAsync(http,
                "evidence.document.read", customerId).ConfigureAwait(false);
            if (advisorNow != advisor || ownerNow != owner ||
                readNow is not { Outcome: "Allow", AccessBasis: "Advisor", ConsentVersion: > 0 } ||
                evidenceNow is not { Outcome: "Allow", AccessBasis: "Advisor", ConsentVersion: > 0 } ||
                readNow.PolicyVersion != read.PolicyVersion || evidenceNow.PolicyVersion != evidenceRead.PolicyVersion ||
                readNow.SubjectVersion != read.SubjectVersion || evidenceNow.SubjectVersion != evidenceRead.SubjectVersion ||
                readNow.CustomerVersion != read.CustomerVersion || evidenceNow.CustomerVersion != evidenceRead.CustomerVersion ||
                readNow.ConsentVersion != read.ConsentVersion || evidenceNow.ConsentVersion != evidenceRead.ConsentVersion)
                throw new TenantBoundaryException("ADVISOR_ACCESS_CHANGED", 409);
            return profile;
        }));

        app.MapGet("/product-api/v1/financial-profile", (
            HttpContext http,
            CustomerOwnerClient owners,
            TenantAccessClient access,
            ProductFinancialProfileClient financial,
            ProductEvidenceClient evidence) =>
            InvokeAsync(async () =>
            {
                var session = await owners.SessionAsync(http).ConfigureAwait(false);
                var customer = await owners.OwnedCustomerAsync(
                    session.TenantId, session.ActorId, http.RequestAborted).ConfigureAwait(false)
                    ?? throw new TenantBoundaryException("PRODUCT_CUSTOMER_REQUIRED", 403);

                var read = await access.EvaluateCustomerAsync(
                    http, "financial-profile.profile.read", customer.CustomerId).ConfigureAwait(false);
                if (read.Outcome != "Allow") throw new TenantBoundaryException("ACCESS_DENIED", 403);

                return await ReadProductProfileAsync(
                    http, session, customer.CustomerId, read, access, financial, evidence).ConfigureAwait(false);
            }));

        app.MapGet("/product-api/v1/financial-profile/facts/{financialFactId}", (
            string financialFactId,
            HttpContext http,
            CustomerOwnerClient owners,
            TenantAccessClient access,
            ProductFinancialProfileClient financial,
            ProductEvidenceClient evidence) =>
            InvokeAsync(async () =>
            {
                if (!TenantAccessClient.Identifier(financialFactId, 160))
                    throw new TenantBoundaryException("FINANCIAL_FACT_INVALID", 400);

                var session = await owners.SessionAsync(http).ConfigureAwait(false);
                var customer = await owners.OwnedCustomerAsync(
                    session.TenantId, session.ActorId, http.RequestAborted).ConfigureAwait(false)
                    ?? throw new TenantBoundaryException("PRODUCT_CUSTOMER_REQUIRED", 403);

                var read = await access.EvaluateCustomerAsync(
                    http, "financial-profile.profile.read", customer.CustomerId).ConfigureAwait(false);
                if (read.Outcome != "Allow") throw new TenantBoundaryException("ACCESS_DENIED", 403);

                var evidenceDecision = await access.EvaluateCustomerAsync(
                    http, "evidence.document.read", customer.CustomerId).ConfigureAwait(false);
                if (evidenceDecision.Outcome != "Allow")
                    throw new TenantBoundaryException("ACCESS_DENIED", 403);

                var current = await ReadFinancialFactExactAsync(
                    financialFactId, null, session, customer, read, evidenceDecision,
                    financial, evidence, http.RequestAborted).ConfigureAwait(false)
                    ?? throw new TenantBoundaryException("FINANCIAL_FACT_NOT_FOUND", 404);

                var history = new List<ProductFinancialFactView>(current.Revision);
                for (var revision = current.Revision; revision >= 1; revision--)
                {
                    var item = await ReadFinancialFactExactAsync(
                        financialFactId, revision, session, customer, read, evidenceDecision,
                        financial, evidence, http.RequestAborted).ConfigureAwait(false)
                        ?? throw new TenantBoundaryException("FINANCIAL_FACT_HISTORY_INCOMPLETE", 503);
                    history.Add(item);
                }

                return new ProductFinancialFactDetailView(current, history);
            }));

        app.MapPost("/product-api/v1/financial-profile/from-processing/{jobId}", (
            string jobId,
            ProductFinancialPromotionRequest submission,
            HttpContext http,
            CustomerOwnerClient owners,
            TenantAccessClient access,
            ProductDocumentProcessingClient processing,
            ProductFinancialProfileClient financial,
            ProductEvidenceClient evidence) =>
            InvokeAsync(async () =>
            {
                Validate(jobId, submission);

                var session = await owners.SessionAsync(http).ConfigureAwait(false);
                var customer = await owners.OwnedCustomerAsync(
                    session.TenantId, session.ActorId, http.RequestAborted).ConfigureAwait(false)
                    ?? throw new TenantBoundaryException("PRODUCT_CUSTOMER_REQUIRED", 403);

                var update = await access.EvaluateCustomerAsync(
                    http, "financial-profile.profile.update", customer.CustomerId).ConfigureAwait(false);
                if (update.Outcome != "Allow") throw new TenantBoundaryException("ACCESS_DENIED", 403);
                // This workspace is customer-owned. The Access owner evaluates current Consent
                // when access is delegated; self-access is intentionally SELF_CONSENT_NOT_REQUIRED.
                if (update.AccessBasis != "Self")
                    throw new TenantBoundaryException("PRODUCT_CUSTOMER_REQUIRED", 403);

                var read = await access.EvaluateCustomerAsync(
                    http, "financial-profile.profile.read", customer.CustomerId).ConfigureAwait(false);
                if (read.Outcome != "Allow") throw new TenantBoundaryException("ACCESS_DENIED", 403);

                var jobRead = await access.EvaluateCustomerAsync(
                    http, "job-management.job.read", customer.CustomerId).ConfigureAwait(false);
                var evidenceRead = await access.EvaluateCustomerAsync(
                    http, "evidence.document.read", customer.CustomerId).ConfigureAwait(false);
                if (jobRead.Outcome != "Allow" || evidenceRead.Outcome != "Allow")
                    throw new TenantBoundaryException("ACCESS_DENIED", 403);

                var reviewed = await processing.ReadCompletedResultAsync(
                    session.TenantId,
                    Security(session, customer.CustomerId, jobRead, null),
                    jobId,
                    customer.CustomerId,
                    http.RequestAborted).ConfigureAwait(false);

                if (reviewed.Job.State != JobState.Completed ||
                    reviewed.Result.State != ProcessingState.Completed ||
                    reviewed.Result.Facts.Count + reviewed.Result.SalaryCandidates.Count == 0)
                    throw new TenantBoundaryException("FINANCIAL_REVIEW_NOT_READY", 409);

                var selectedIds = submission.SourceFactIds.ToHashSet(StringComparer.Ordinal);
                var selected = reviewed.Result.Facts.Where(fact => selectedIds.Contains(fact.SourceFactId)).ToArray();
                var choices = (submission.SalaryReviews ?? []).ToDictionary(choice => choice.SourceFactId, StringComparer.Ordinal);
                var candidates = reviewed.Result.SalaryCandidates
                    .Where(candidate => selectedIds.Contains(candidate.SourceFactId)).ToArray();
                if (selected.Length + candidates.Length != selectedIds.Count ||
                    candidates.Length != choices.Count ||
                    selected.Any(fact => choices.ContainsKey(fact.SourceFactId) || !SupportedFactTypes.Contains(fact.FactType) ||
                        fact.CustomerId != customer.CustomerId || fact.DocumentVersionId != reviewed.Job.PayloadReference) ||
                    candidates.Any(candidate => !SalarySlipReviewRules.Valid(candidate) ||
                        candidate.CustomerId != customer.CustomerId || candidate.DocumentVersionId != reviewed.Job.PayloadReference ||
                        !choices.TryGetValue(candidate.SourceFactId, out var choice) || !choice.Confirmed ||
                        !SalarySlipReviewRules.Currency(choice.Currency)))
                    throw new TenantBoundaryException("FINANCIAL_REVIEW_SELECTION_INVALID", 400);

                ValidatedSourceFact[] confirmed;
                try
                {
                    confirmed = candidates.Select(candidate =>
                    {
                        var choice = choices[candidate.SourceFactId];
                        return SalarySlipReviewRules.Confirm(candidate, choice.Currency, choice.Amount ?? candidate.ExtractedAmount);
                    }).ToArray();
                }
                catch (ArgumentException) { throw new TenantBoundaryException("FINANCIAL_REVIEW_SELECTION_INVALID", 400); }

                IReadOnlyDictionary<string, string> reviewedTypes = new Dictionary<string, string>();
                try
                {
                    if (selected.Length != 0 || submission.AssetTypes?.Count > 0)
                        reviewedTypes = FinancialSourceFactBoundary.ReviewedTypes(
                            selected.Select(fact => (fact.SourceFactId, fact.FactType, (string?)fact.ExtractionVersion)).ToArray(),
                            submission.AssetTypes?.Select(choice => (choice.SourceFactId, choice.AssetType)).ToArray());
                }
                catch (FinancialSourceSelectionException failure)
                { throw new TenantBoundaryException(failure.Code, 400); }
                var normalizedFacts = selected.Select(fact => fact with { FactType = reviewedTypes[fact.SourceFactId] })
                    .Concat(confirmed).ToArray();
                if (normalizedFacts.GroupBy(fact => fact.FactType + "|" + fact.Label, StringComparer.Ordinal)
                    .Any(group => group.Count() > 1))
                    throw new TenantBoundaryException("FINANCIAL_REVIEW_DUPLICATE_FACT", 409);

                var now = DateTimeOffset.UtcNow;
                var request = new ContractRequest<NormalizeSourceFacts>(
                    Vs02ContractNames.NormalizeSourceFacts,
                    ContractGuard.CurrentVersion,
                    "request-financial-review-" + submission.OperationId,
                    "correlation-financial-review-" + submission.OperationId,
                    jobId,
                    Security(session, customer.CustomerId, update, null),
                    submission.OperationId,
                    new NormalizeSourceFacts(
                        ProfileId(customer.CustomerId),
                        customer.CustomerId,
                        reviewed.Result.ProcessingId,
                        normalizedFacts,
                        "reviewed-document-facts/1.0.0",
                        now));

                var normalized = await financial.NormalizeAsync(
                    request, http.RequestAborted).ConfigureAwait(false);
                if (normalized.Outcome != ContractOutcome.Success || normalized.Data is null)
                {
                    var conflict = normalized.Error?.Category == ContractErrorCategory.Conflict;
                    throw new TenantBoundaryException(
                        conflict ? "FINANCIAL_PROFILE_CONFLICT" : "FINANCIAL_PROFILE_UPDATE_REJECTED",
                        conflict ? 409 : 400);
                }

                var profile = await ReadProductProfileAsync(
                    http, session, customer.CustomerId, read, access, financial, evidence).ConfigureAwait(false);
                return new ProductFinancialPromotionResult(
                    profile,
                    normalized.Data.Facts.Count);
            }));
    }

    private static async Task<ProductFinancialProfileView> ReadProductProfileAsync(
        HttpContext http,
        CustomerOwnerSession session,
        string customerId,
        CustomerAccessDecision profileDecision,
        TenantAccessClient access,
        ProductFinancialProfileClient financial,
        ProductEvidenceClient evidence)
    {
        var request = new ContractRequest<GetFinancialProfile>(
            Vs02ContractNames.GetFinancialProfile,
            ContractGuard.CurrentVersion,
            "request-financial-profile-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-profile-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customerId, profileDecision, null),
            null,
            new GetFinancialProfile(ProfileId(customerId), customerId));

        var profileResult = await financial.ProfileAsync(
            request, http.RequestAborted).ConfigureAwait(false);
        if (profileResult.Outcome == ContractOutcome.Rejected &&
            profileResult.Error?.Category == ContractErrorCategory.NotFound)
            return new ProductFinancialProfileView(
                ProfileId(customerId), 0, null, [], "Temporary data");

        if (profileResult.Outcome != ContractOutcome.Success || profileResult.Data is null)
            throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_UNAVAILABLE", 503);

        var evidenceDecision = await access.EvaluateCustomerAsync(
            http, "evidence.document.read", customerId).ConfigureAwait(false);
        if (evidenceDecision.Outcome != "Allow")
            throw new TenantBoundaryException("ACCESS_DENIED", 403);

        var names = await ReadEvidenceNamesAsync(
            session, customerId, evidenceDecision, evidence, http.RequestAborted).ConfigureAwait(false);

        var facts = new List<ProductFinancialFactView>();
        foreach (var fact in profileResult.Data.Facts.OrderBy(
                     fact => fact.FactType, StringComparer.Ordinal).ThenBy(
                     fact => fact.Label, StringComparer.Ordinal))
        {
            var provenanceRequest = new ContractRequest<GetFinancialProvenance>(
                Vs02ContractNames.GetFinancialProvenance,
                ContractGuard.CurrentVersion,
                "request-financial-source-" + Guid.NewGuid().ToString("N"),
                "correlation-financial-source-" + Guid.NewGuid().ToString("N"),
                null,
                Security(session, customerId, profileDecision, null),
                null,
                new GetFinancialProvenance(fact.FinancialProvenanceId, customerId));
            var provenance = await financial.ProvenanceAsync(
                provenanceRequest, http.RequestAborted).ConfigureAwait(false);
            if (provenance.Outcome != ContractOutcome.Success || provenance.Data is null)
                throw new TenantBoundaryException("FINANCIAL_PROFILE_PROVENANCE_UNAVAILABLE", 503);

            facts.Add(new ProductFinancialFactView(
                fact.FinancialFactId,
                FinancialSourceFactBoundary.ForCustomer(fact.FactType),
                fact.Label,
                fact.Value,
                fact.Currency,
                fact.EffectiveDate,
                fact.Revision,
                new ProductFinancialSourceView(
                    names.GetValueOrDefault(provenance.Data.DocumentVersionId, "Uploaded document"),
                    provenance.Data.DocumentVersionId,
                    provenance.Data.RecordedAt,
                    provenance.Data.SourceFactId,
                    provenance.Data.FinancialProvenanceId),
                FinancialSourceFactBoundary.CustomerAssetType(fact.FactType)));
        }

        return new ProductFinancialProfileView(
            profileResult.Data.FinancialProfileId,
            profileResult.Data.Revision,
            profileResult.Data.UpdatedAt,
            facts,
            "Temporary data");
    }

    private static async Task<IReadOnlyDictionary<string, string>> ReadEvidenceNamesAsync(
        CustomerOwnerSession session,
        string customerId,
        CustomerAccessDecision evidenceDecision,
        ProductEvidenceClient evidence,
        CancellationToken ct)
    {
        var libraryRequest = new ContractRequest<ListCustomerEvidence>(
            App02ContractNames.ListCustomerEvidence,
            ContractGuard.CurrentVersion,
            "request-financial-sources-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-sources-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customerId, evidenceDecision, null),
            null,
            new ListCustomerEvidence(customerId, 100));
        var library = await evidence.ListAsync(
            session.TenantId,
            session.AuthenticationContextId,
            libraryRequest,
            ct).ConfigureAwait(false);
        return library.Items.ToDictionary(
            item => item.DocumentVersionId,
            item => item.OriginalFileName,
            StringComparer.Ordinal);
    }

    private static async Task<ProductFinancialFactView?> ReadFinancialFactAsync(
        string financialFactId,
        int? revision,
        CustomerOwnerSession session,
        CustomerOwnerWorkspace customer,
        CustomerAccessDecision profileDecision,
        ProductFinancialProfileClient financial,
        IReadOnlyDictionary<string, string> sourceNames,
        CancellationToken ct)
    {
        var factRequest = new ContractRequest<GetFinancialFact>(
            Vs02ContractNames.GetFinancialFact,
            ContractGuard.CurrentVersion,
            "request-financial-fact-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-fact-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customer.CustomerId, profileDecision, null),
            null,
            new GetFinancialFact(financialFactId, customer.CustomerId, revision));
        var factResult = await financial.FactAsync(factRequest, ct).ConfigureAwait(false);
        if (factResult.Outcome == ContractOutcome.Rejected &&
            factResult.Error?.Category == ContractErrorCategory.NotFound)
            return null;
        if (factResult.Outcome != ContractOutcome.Success || factResult.Data is null)
            throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_UNAVAILABLE", 503);

        var provenanceRequest = new ContractRequest<GetFinancialProvenance>(
            Vs02ContractNames.GetFinancialProvenance,
            ContractGuard.CurrentVersion,
            "request-financial-source-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-source-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customer.CustomerId, profileDecision, null),
            null,
            new GetFinancialProvenance(factResult.Data.FinancialProvenanceId, customer.CustomerId));
        var provenance = await financial.ProvenanceAsync(provenanceRequest, ct).ConfigureAwait(false);
        if (provenance.Outcome != ContractOutcome.Success || provenance.Data is null)
            throw new TenantBoundaryException("FINANCIAL_PROFILE_PROVENANCE_UNAVAILABLE", 503);

        return new ProductFinancialFactView(
            factResult.Data.FinancialFactId,
            FinancialSourceFactBoundary.ForCustomer(factResult.Data.FactType),
            factResult.Data.Label,
            factResult.Data.Value,
            factResult.Data.Currency,
            factResult.Data.EffectiveDate,
            factResult.Data.Revision,
            new ProductFinancialSourceView(
                sourceNames.GetValueOrDefault(provenance.Data.DocumentVersionId, "Uploaded document"),
                provenance.Data.DocumentVersionId,
                provenance.Data.RecordedAt,
                provenance.Data.SourceFactId,
                provenance.Data.FinancialProvenanceId),
            FinancialSourceFactBoundary.CustomerAssetType(factResult.Data.FactType));
    }

    private static async Task<ProductFinancialFactView?> ReadFinancialFactExactAsync(
        string financialFactId,
        int? revision,
        CustomerOwnerSession session,
        CustomerOwnerWorkspace customer,
        CustomerAccessDecision profileDecision,
        CustomerAccessDecision evidenceDecision,
        ProductFinancialProfileClient financial,
        ProductEvidenceClient evidence,
        CancellationToken ct)
    {
        var factRequest = new ContractRequest<GetFinancialFact>(
            Vs02ContractNames.GetFinancialFact,
            ContractGuard.CurrentVersion,
            "request-financial-fact-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-fact-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customer.CustomerId, profileDecision, null),
            null,
            new GetFinancialFact(financialFactId, customer.CustomerId, revision));
        var factResult = await financial.FactAsync(factRequest, ct).ConfigureAwait(false);
        if (factResult.Outcome == ContractOutcome.Rejected &&
            factResult.Error?.Category == ContractErrorCategory.NotFound)
            return null;
        if (factResult.Outcome != ContractOutcome.Success || factResult.Data is null)
            throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_UNAVAILABLE", 503);

        var provenanceRequest = new ContractRequest<GetFinancialProvenance>(
            Vs02ContractNames.GetFinancialProvenance,
            ContractGuard.CurrentVersion,
            "request-financial-source-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-source-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customer.CustomerId, profileDecision, null),
            null,
            new GetFinancialProvenance(factResult.Data.FinancialProvenanceId, customer.CustomerId));
        var provenance = await financial.ProvenanceAsync(provenanceRequest, ct).ConfigureAwait(false);
        if (provenance.Outcome != ContractOutcome.Success || provenance.Data is null)
            throw new TenantBoundaryException("FINANCIAL_PROFILE_PROVENANCE_UNAVAILABLE", 503);

        var referenceRequest = new ContractRequest<GetEvidenceReference>(
            Vs02ContractNames.GetEvidenceReference,
            ContractGuard.CurrentVersion,
            "request-financial-evidence-reference-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-evidence-reference-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customer.CustomerId, evidenceDecision, null),
            null,
            new GetEvidenceReference(provenance.Data.DocumentVersionId, customer.CustomerId));
        var reference = await evidence.ReferenceAsync(
            session.TenantId, session.AuthenticationContextId, referenceRequest, ct).ConfigureAwait(false);
        if (reference.Outcome != ContractOutcome.Success || reference.Data is null)
            throw new TenantBoundaryException("FINANCIAL_SOURCE_DOCUMENT_UNAVAILABLE", 404);

        var metadataRequest = new ContractRequest<GetEvidenceMetadata>(
            Vs02ContractNames.GetEvidenceMetadata,
            ContractGuard.CurrentVersion,
            "request-financial-evidence-metadata-" + Guid.NewGuid().ToString("N"),
            "correlation-financial-evidence-metadata-" + Guid.NewGuid().ToString("N"),
            null,
            Security(session, customer.CustomerId, evidenceDecision, null),
            null,
            new GetEvidenceMetadata(reference.Data.DocumentId, customer.CustomerId));
        var metadata = await evidence.MetadataAsync(
            session.TenantId, session.AuthenticationContextId, metadataRequest, ct).ConfigureAwait(false);
        if (metadata.Outcome != ContractOutcome.Success || metadata.Data is null)
            throw new TenantBoundaryException("FINANCIAL_SOURCE_DOCUMENT_UNAVAILABLE", 404);
        var version = metadata.Data.Versions.SingleOrDefault(
            item => item.DocumentVersionId == provenance.Data.DocumentVersionId)
            ?? throw new TenantBoundaryException("FINANCIAL_SOURCE_DOCUMENT_UNAVAILABLE", 404);

        return new ProductFinancialFactView(
            factResult.Data.FinancialFactId,
            FinancialSourceFactBoundary.ForCustomer(factResult.Data.FactType),
            factResult.Data.Label,
            factResult.Data.Value,
            factResult.Data.Currency,
            factResult.Data.EffectiveDate,
            factResult.Data.Revision,
            new ProductFinancialSourceView(
                version.OriginalFileName,
                provenance.Data.DocumentVersionId,
                provenance.Data.RecordedAt,
                provenance.Data.SourceFactId,
                provenance.Data.FinancialProvenanceId),
            FinancialSourceFactBoundary.CustomerAssetType(factResult.Data.FactType));
    }

    private static TrustedSecurityContext Security(
        CustomerOwnerSession session,
        string customerId,
        CustomerAccessDecision decision,
        string? consentReferenceId) => new(
        new ActorContext(session.ActorId, decision.AccessBasis == "Advisor" ? "FinancialAdvisor" : "Customer", DateTimeOffset.UtcNow, session.AuthenticationContextId),
        new WorkloadContext("customer-web", "local-uat-workspace:" + session.TenantId),
        new AccessContext("customer-advice", consentReferenceId, decision.DecisionId, customerId));

    private static string ProfileId(string customerId) => "financial-profile-" + customerId;

    private static void Validate(string jobId, ProductFinancialPromotionRequest submission)
    {
        if (!TenantAccessClient.Identifier(jobId, 160) ||
            !jobId.StartsWith("job-processing-", StringComparison.Ordinal))
            throw new TenantBoundaryException("PROCESSING_JOB_INVALID", 400);
        if (submission.OperationId is null || submission.OperationId.Length != 32 ||
            submission.OperationId.Any(character =>
                !char.IsAsciiHexDigit(character) || char.IsAsciiLetterUpper(character)))
            throw new TenantBoundaryException("FINANCIAL_OPERATION_INVALID", 400);
        if (submission.SourceFactIds is null ||
            submission.SourceFactIds.Count is < 1 or > 50 ||
            submission.SourceFactIds.Distinct(StringComparer.Ordinal).Count() != submission.SourceFactIds.Count ||
            submission.SourceFactIds.Any(id => !TenantAccessClient.Identifier(id, 160)))
            throw new TenantBoundaryException("FINANCIAL_REVIEW_SELECTION_INVALID", 400);
        if (submission.SalaryReviews?.Count > 50 ||
            submission.SalaryReviews?.Any(choice => choice is null || !choice.Confirmed ||
                !TenantAccessClient.Identifier(choice.SourceFactId, 160) || !SalarySlipReviewRules.Currency(choice.Currency)) == true ||
            submission.SalaryReviews?.Select(choice => choice.SourceFactId).Distinct(StringComparer.Ordinal).Count() !=
                (submission.SalaryReviews?.Count ?? 0) && submission.SalaryReviews is not null)
            throw new TenantBoundaryException("FINANCIAL_REVIEW_SELECTION_INVALID", 400);
        if (submission.AssetTypes?.Count > 50 || submission.AssetTypes?.Any(choice => choice is null ||
                !TenantAccessClient.Identifier(choice.SourceFactId, 160) || choice.AssetType is not ("PROPERTY" or "VEHICLE" or "BANK_ACCOUNT")) == true)
            throw new TenantBoundaryException("FINANCIAL_REVIEW_SELECTION_INVALID", 400);
    }

    private static async Task<IResult> InvokeAsync<T>(Func<Task<T>> operation)
    {
        try { return Results.Ok(await operation().ConfigureAwait(false)); }
        catch (TenantBoundaryException failure)
        { return Results.Json(new { error = failure.Code }, statusCode: failure.Status); }
        catch (Exception failure) when (failure is HttpRequestException or JsonException or NotSupportedException)
        { return Results.Json(new { error = "FINANCIAL_PROFILE_OWNER_UNAVAILABLE" }, statusCode: 503); }
        catch (OperationCanceledException)
        { return Results.Json(new { error = "FINANCIAL_PROFILE_OWNER_UNAVAILABLE" }, statusCode: 503); }
    }
}

public sealed class ProductFinancialProfileClient : IDisposable
{
    private readonly HttpClient client = new(new SocketsHttpHandler
    { AllowAutoRedirect = false, UseProxy = false })
    { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 1_048_576 };
    private readonly Uri endpoint;

    public ProductFinancialProfileClient(IConfiguration configuration)
    {
        endpoint = TenantAccessIntegration.LoopbackRoot(
            TenantAccessIntegration.Required(configuration, "Monergy:Product:FinancialProfileUrl"));
    }

    public Task<ContractResult<FinancialProfileDetails>> ProfileAsync(
        ContractRequest<GetFinancialProfile> request,
        CancellationToken ct) =>
        SendAsync<GetFinancialProfile, FinancialProfileDetails>("contracts/cid-030/v1", request, ct);

    public Task<ContractResult<NormalizationResult>> NormalizeAsync(
        ContractRequest<NormalizeSourceFacts> request,
        CancellationToken ct) =>
        SendAsync<NormalizeSourceFacts, NormalizationResult>("contracts/cid-031/v1", request, ct);

    public Task<ContractResult<AuthoritativeFinancialFact>> FactAsync(
        ContractRequest<GetFinancialFact> request,
        CancellationToken ct) =>
        SendAsync<GetFinancialFact, AuthoritativeFinancialFact>("contracts/cid-032/v1", request, ct);

    public Task<ContractResult<FinancialProvenance>> ProvenanceAsync(
        ContractRequest<GetFinancialProvenance> request,
        CancellationToken ct) =>
        SendAsync<GetFinancialProvenance, FinancialProvenance>("contracts/cid-033/v1", request, ct);

    private async Task<ContractResult<TData>> SendAsync<TPayload, TData>(
        string path,
        ContractRequest<TPayload> request,
        CancellationToken ct)
    {
        try
        {
            var tenant = LocalTenantSecurityContext.RequireTenant(
                request.Security.Workload?.WorkloadIdentityId,
                null,
                "local-uat-workspace");
            using var message = new HttpRequestMessage(HttpMethod.Post, new Uri(endpoint, path))
            {
                Content = JsonContent.Create(request, options: ContractJson.Options),
            };
            message.Headers.Add("X-Monergy-Tenant", tenant);
            message.Headers.Add("X-Monergy-Session", request.Security.Actor.AuthenticationContextId);
            using var response = await client.SendAsync(message, ct).ConfigureAwait(false);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
                throw new TenantBoundaryException("TENANT_SESSION_INVALID", 401);
            if (response.StatusCode == HttpStatusCode.Forbidden)
                throw new TenantBoundaryException("ACCESS_DENIED", 403);
            if ((int)response.StatusCode >= 500 ||
                (int)response.StatusCode is >= 300 and < 400)
                throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_UNAVAILABLE", 503);

            var result = await response.Content.ReadFromJsonAsync<ContractResult<TData>>(
                ContractJson.Options, ct).ConfigureAwait(false)
                ?? throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_RESPONSE_INVALID", 503);
            if (!string.Equals(result.ContractName, request.ContractName, StringComparison.Ordinal) ||
                !string.Equals(result.ContractVersion, request.ContractVersion, StringComparison.Ordinal) ||
                !string.Equals(result.RequestId, request.RequestId, StringComparison.Ordinal) ||
                !string.Equals(result.CorrelationId, request.CorrelationId, StringComparison.Ordinal))
                throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_RESPONSE_INVALID", 503);
            return result;
        }
        catch (Exception error) when (error is HttpRequestException or JsonException or NotSupportedException)
        { throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_UNAVAILABLE", 503); }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        { throw new TenantBoundaryException("FINANCIAL_PROFILE_OWNER_UNAVAILABLE", 503); }
    }

    public void Dispose() => client.Dispose();
}

