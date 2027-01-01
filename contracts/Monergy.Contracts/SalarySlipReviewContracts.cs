namespace Monergy.Contracts;

public static class SalarySlipReviewContractNames
{
    public const string CandidatesProduced = "SalarySlipReviewCandidatesProduced";
}

// A review candidate is not a validated financial fact. Its suggested currency may be absent.
public sealed record SalarySlipReviewCandidate(
    string SourceFactId, string CustomerId, decimal ExtractedAmount, string? SuggestedCurrency,
    string CurrencyBasis, DateOnly EffectiveDate, string DateBasis, DateOnly? PeriodStart,
    DateOnly? PeriodEnd, DateOnly? PaymentDate, string SourceLocation, decimal Confidence,
    string EvidenceId, string DocumentVersionId, string ExtractionVersion);

public sealed record SalarySlipReviewProvenance(
    SalarySlipReviewCandidate Candidate, string ConfirmedCurrency, decimal ConfirmedAmount, bool CustomerConfirmed);

public sealed record SalarySlipReviewCandidatesProducedPayload(
    string ProcessingId, string CustomerId, string EvidenceId, string DocumentVersionId,
    IReadOnlyList<SalarySlipReviewCandidate> Candidates);
