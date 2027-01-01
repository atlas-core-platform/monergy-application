using System.Globalization;

namespace Monergy.Contracts;

public static class SalarySlipReviewRules
{
    private static readonly HashSet<string> Currencies = new(StringComparer.Ordinal)
    { "INR", "USD", "EUR", "GBP", "CAD", "AUD", "SGD", "AED" };

    public static bool Currency(string? value) => value is not null && Currencies.Contains(value);

    public static bool Valid(SalarySlipReviewCandidate? c)
    {
        if (c is null || string.IsNullOrWhiteSpace(c.SourceFactId) || string.IsNullOrWhiteSpace(c.CustomerId) ||
            string.IsNullOrWhiteSpace(c.EvidenceId) || string.IsNullOrWhiteSpace(c.DocumentVersionId) ||
            string.IsNullOrWhiteSpace(c.SourceLocation) || c.SourceLocation.Length > 160 ||
            c.ExtractionVersion != "salary-slip-review/1.0.0" || c.ExtractedAmount < 0 ||
            c.ExtractedAmount > 1_000_000_000_000m || decimal.Round(c.ExtractedAmount, 2) != c.ExtractedAmount ||
            c.Confidence is < 0 or > 1 || c.PeriodStart is not DateOnly start || c.PeriodEnd is not DateOnly end ||
            start.Year < 1900 || start.Day != 1 || end != new DateOnly(start.Year, start.Month, DateTime.DaysInMonth(start.Year, start.Month)))
            return false;
        return (c.DateBasis == "PAYMENT_DATE" && c.PaymentDate == c.EffectiveDate ||
                c.DateBasis == "PAYROLL_PERIOD_END" && c.PaymentDate is null && c.EffectiveDate == end) &&
            (c.CurrencyBasis is "DOCUMENT_CODE" or "SYMBOL" or "CONTEXT" or "DEFAULT"
                ? Currency(c.SuggestedCurrency)
                : c.CurrencyBasis is "UNRESOLVED" or "CONFLICT" && c.SuggestedCurrency is null);
    }

    public static ValidatedSourceFact Confirm(SalarySlipReviewCandidate candidate, string currency, decimal amount)
    {
        if (!Valid(candidate) || !Currency(currency) || amount < 0 || amount > 1_000_000_000_000m ||
            decimal.Round(amount, 2) != amount)
            throw new ArgumentException("Invalid salary review.");
        return new(candidate.SourceFactId, candidate.CustomerId, "INCOME", "Net pay", amount, currency,
            candidate.EffectiveDate, candidate.SourceLocation, candidate.Confidence, candidate.EvidenceId,
            candidate.DocumentVersionId, candidate.ExtractionVersion, "salary-slip-review-validation/1.0.0")
        { SalaryReview = new(candidate, currency, amount, true) };
    }

    public static bool Valid(ValidatedSourceFact fact) =>
        fact.SalaryReview is not { } review ||
        review.CustomerConfirmed && Valid(review.Candidate) && Currency(review.ConfirmedCurrency) &&
        review.ConfirmedCurrency == fact.Currency && review.ConfirmedAmount == fact.CandidateValue &&
        review.ConfirmedAmount >= 0 && review.ConfirmedAmount <= 1_000_000_000_000m &&
        decimal.Round(review.ConfirmedAmount, 2) == review.ConfirmedAmount &&
        review.Candidate.SourceFactId == fact.SourceFactId && review.Candidate.CustomerId == fact.CustomerId &&
        review.Candidate.EvidenceId == fact.EvidenceId && review.Candidate.DocumentVersionId == fact.DocumentVersionId &&
        review.Candidate.EffectiveDate == fact.EffectiveDate && review.Candidate.ExtractionVersion == fact.ExtractionVersion &&
        review.Candidate.SourceLocation == fact.SourceLocation && review.Candidate.Confidence == fact.Confidence &&
        fact.ValidationVersion == "salary-slip-review-validation/1.0.0" &&
        fact.FactType == "INCOME" && fact.Label == "Net pay";
}
