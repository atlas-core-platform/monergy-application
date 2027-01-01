using System.Text.Json.Serialization;

namespace Monergy.Contracts;

public static class Vs02ContractNames
{
    public const string CreateDocumentVersion = "CreateDocumentVersion";
    public const string GetEvidenceMetadata = "GetEvidenceMetadata";
    public const string GetEvidenceReference = "GetEvidenceReference";
    public const string EvidenceRegistered = "EvidenceRegistered";
    public const string EvidenceVersionCreated = "EvidenceVersionCreated";
    public const string ProcessDocument = "ProcessDocument";
    public const string GetProcessingStatus = "GetProcessingStatus";
    public const string ValidatedSourceFactsProduced = "ValidatedSourceFactsProduced";
    public const string GetFinancialProfile = "GetFinancialProfile";
    public const string NormalizeSourceFacts = "NormalizeSourceFacts";
    public const string GetFinancialFact = "GetFinancialFact";
    public const string GetFinancialProvenance = "GetFinancialProvenance";
    public const string FinancialFactCreated = "FinancialFactCreated";
    public const string FinancialFactUpdated = "FinancialFactUpdated";
    public const string FinancialProfileChanged = "FinancialProfileChanged";
    public const string ScheduleJob = "ScheduleJob";
    public const string CancelJob = "CancelJob";
    public const string GetJobStatus = "GetJobStatus";
    public const string JobStarted = "JobStarted";
    public const string JobCompleted = "JobCompleted";
    public const string JobFailed = "JobFailed";
}

public sealed record CreateDocumentVersion(
    string DocumentId,
    string DocumentVersionId,
    string EvidenceId,
    string CustomerId,
    string SourceName,
    string OriginalFileName,
    string DeclaredContentType,
    string ContentReference,
    string ContentSha256,
    DateTimeOffset ReceivedAt);

public sealed record DocumentVersionCreatedResult(
    string DocumentId,
    string DocumentVersionId,
    string EvidenceId,
    int Version,
    string ContentReference,
    string ContentSha256,
    DateTimeOffset CreatedAt);

public sealed record GetEvidenceMetadata(string DocumentId, string CustomerId);

public sealed record EvidenceVersionMetadata(
    string DocumentVersionId,
    string EvidenceId,
    int Version,
    string SourceName,
    string OriginalFileName,
    string ContentType,
    string ContentSha256,
    DateTimeOffset ReceivedAt);

public sealed record EvidenceMetadata(
    string DocumentId,
    string CustomerId,
    IReadOnlyList<EvidenceVersionMetadata> Versions);

public sealed record GetEvidenceReference(string DocumentVersionId, string CustomerId);

public sealed record EvidenceReference(
    string EvidenceId,
    string DocumentId,
    string DocumentVersionId,
    string CustomerId,
    string ContentReference,
    string ContentSha256,
    string ContentType);

public sealed record EvidenceRegisteredPayload(string EvidenceId, string DocumentId, string CustomerId);

public sealed record EvidenceVersionCreatedPayload(
    string EvidenceId,
    string DocumentId,
    string DocumentVersionId,
    int Version,
    string ContentSha256);

public sealed record ProcessDocument(
    string ProcessingId,
    string DocumentVersionId,
    string EvidenceReferenceId,
    string CustomerId,
    DateTimeOffset RequestedAt);

[JsonConverter(typeof(JsonStringEnumConverter<ProcessingState>))]
public enum ProcessingState
{
    Accepted,
    Running,
    Completed,
    Failed,
}

public sealed record ProcessingStatus(
    string ProcessingId,
    string DocumentVersionId,
    ProcessingState State,
    string? FailureCode,
    bool Retryable,
    DateTimeOffset UpdatedAt);

public sealed record GetProcessingStatus(string ProcessingId, string CustomerId);

public sealed record ValidatedSourceFact(
    string SourceFactId,
    string CustomerId,
    string FactType,
    string Label,
    decimal CandidateValue,
    string Currency,
    DateOnly EffectiveDate,
    string SourceLocation,
    decimal Confidence,
    string EvidenceId,
    string DocumentVersionId,
    string ExtractionVersion,
    string ValidationVersion)
{
    public SalarySlipReviewProvenance? SalaryReview { get; init; }
}

public sealed record ValidatedSourceFactsProducedPayload(
    string ProcessingId,
    string CustomerId,
    string EvidenceId,
    string DocumentVersionId,
    IReadOnlyList<ValidatedSourceFact> Facts);

public sealed record NormalizeSourceFacts(
    string FinancialProfileId,
    string CustomerId,
    string ProcessingId,
    IReadOnlyList<ValidatedSourceFact> Facts,
    string NormalizationVersion,
    DateTimeOffset RequestedAt);

public sealed record NormalizedFinancialFact(
    string FinancialFactId,
    string FinancialProfileId,
    string CustomerId,
    string FactType,
    string Label,
    decimal Value,
    string Currency,
    DateOnly EffectiveDate,
    int Revision,
    string FinancialProvenanceId,
    bool Created);

public sealed record NormalizationResult(IReadOnlyList<NormalizedFinancialFact> Facts);

public sealed record GetFinancialProfile(string FinancialProfileId, string CustomerId);

public sealed record GetFinancialFact(
    string FinancialFactId,
    string CustomerId,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Revision = null);

public sealed record AuthoritativeFinancialFact(
    string FinancialFactId,
    string FinancialProfileId,
    string CustomerId,
    string FactType,
    string Label,
    decimal Value,
    string Currency,
    DateOnly EffectiveDate,
    int Revision,
    string FinancialProvenanceId);

public sealed record FinancialProfileDetails(
    string FinancialProfileId,
    string CustomerId,
    int Revision,
    DateTimeOffset UpdatedAt,
    IReadOnlyList<AuthoritativeFinancialFact> Facts);

public sealed record GetFinancialProvenance(string FinancialProvenanceId, string CustomerId);

public sealed record FinancialProvenance(
    string FinancialProvenanceId,
    string FinancialFactId,
    string CustomerId,
    string EvidenceId,
    string DocumentVersionId,
    string SourceFactId,
    string ExtractionVersion,
    string ValidationVersion,
    string NormalizationVersion,
    string ActorId,
    string WorkloadIdentityId,
    DateTimeOffset RecordedAt,
    string CorrelationId,
    string? CausationId)
{
    public SalarySlipReviewProvenance? SalaryReview { get; init; }
}

public sealed record FinancialFactChangedPayload(
    string FinancialProfileId,
    string FinancialFactId,
    string FactType,
    DateTimeOffset ChangedAt,
    string FinancialProvenanceId,
    int Revision);

public sealed record FinancialProfileChangedPayload(
    string FinancialProfileId,
    string CustomerId,
    DateTimeOffset ChangedAt,
    int Revision,
    IReadOnlyList<string> FinancialFactIds);

public sealed record ScheduleJob(
    string JobId,
    string JobName,
    string OwnerService,
    string PayloadReference,
    string CustomerId,
    DateTimeOffset RequestedAt);

[JsonConverter(typeof(JsonStringEnumConverter<JobState>))]
public enum JobState
{
    Scheduled,
    Running,
    CancellationRequested,
    Completed,
    Failed,
    Cancelled,
}

public sealed record ScheduledJob(
    string JobId,
    string JobName,
    string OwnerService,
    string PayloadReference,
    string CustomerId,
    JobState State,
    int Attempt,
    string? FailureCode,
    bool Retryable,
    DateTimeOffset UpdatedAt);

public sealed record GetJobStatus(string JobId, string CustomerId);

public sealed record CancelJob(string JobId, string CustomerId, string Reason);

public sealed record JobStartedPayload(
    string JobId,
    string JobName,
    string OwnerService,
    string CustomerId,
    int Attempt,
    DateTimeOffset StartedAt);

public sealed record JobCompletedPayload(
    string JobId,
    string JobName,
    string OwnerService,
    string CustomerId,
    int Attempt,
    string? OutcomeReference,
    DateTimeOffset CompletedAt);

public sealed record JobFailedPayload(
    string JobId,
    string JobName,
    string OwnerService,
    string CustomerId,
    int Attempt,
    string FailureCode,
    bool Retryable,
    DateTimeOffset FailedAt);
