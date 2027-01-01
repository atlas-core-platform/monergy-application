using System.Globalization;
using System.Security.Cryptography;
using Monergy.Contracts;
using Monergy.Services.DocumentIntelligence.Application;
using Monergy.Services.DocumentIntelligence.Infrastructure;
using Xunit;

namespace Monergy.Vs02.Tests;

public sealed class SalarySlipReviewTests
{
    private static EvidenceContent Source()
    {
        var bytes = File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "Fixtures", "salary-slip.png"));
        return new(new EvidenceReference("evidence-review", "document-review", "version-review", "customer-001",
            "reference://salary-review", Convert.ToHexStringLower(SHA256.HashData(bytes)), "image/png"), "", bytes);
    }

    private static string Tsv(string lines) =>
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n" +
        string.Join('\n', lines.Split('|').SelectMany((line, index) => line.Split(' ').Select((word, number) =>
            string.Create(CultureInfo.InvariantCulture, $"5\t1\t1\t1\t{index + 1}\t{number + 1}\t10\t10\t100\t40\t99\t{word}"))));

    private sealed class Recognizer(string text) : IImageTextRecognizer
    {
        public Task<string> RecognizeAsync(byte[] png, CancellationToken cancellationToken) => Task.FromResult(Tsv(text));
    }

    private static Task<DocumentExtraction> Extract(string lines) =>
        new SalarySlipPngExtractor(new Recognizer(lines)).ExtractWithReviewAsync(Source(), "processing-review", default);

    [Theory]
    [InlineData("", "", "UNRESOLVED", null)]
    [InlineData("Currency: USD|", "", "CONTEXT", "USD")]
    [InlineData("Currency: USD|", "INR ", "CONFLICT", null)]
    [InlineData("", "₹ ", "SYMBOL", "INR")]
    [InlineData("", "$ ", "UNRESOLVED", null)]
    [InlineData("", "EUR ", "DOCUMENT_CODE", "EUR")]
    public async Task PeriodAndCurrencyRemainProvisionalUntilCustomerConfirmation(
        string context, string prefix, string basis, string? suggested)
    {
        var extraction = await Extract("Payslip for the month of February 2024|" + context +
            "Annual Salary: 900000|Year To Date Net Pay: 100000|Net Pay: " + prefix + "12345.67");
        Assert.Empty(extraction.Facts);
        var candidate = Assert.Single(extraction.SalaryCandidates);
        Assert.True(SalarySlipReviewRules.Valid(candidate));
        Assert.Equal(new DateOnly(2024, 2, 1), candidate.PeriodStart);
        Assert.Equal(new DateOnly(2024, 2, 29), candidate.PeriodEnd);
        Assert.Equal(candidate.PeriodEnd, candidate.EffectiveDate);
        Assert.Null(candidate.PaymentDate);
        Assert.Equal("PAYROLL_PERIOD_END", candidate.DateBasis);
        Assert.Equal(basis, candidate.CurrencyBasis);
        Assert.Equal(suggested, candidate.SuggestedCurrency);
        Assert.Equal(12345.67m, candidate.ExtractedAmount);
        var confirmed = SalarySlipReviewRules.Confirm(candidate, "USD", 12346m);
        Assert.True(SalarySlipReviewRules.Valid(confirmed));
        Assert.Equal(12346m, confirmed.CandidateValue);
        Assert.Equal(12345.67m, confirmed.SalaryReview!.Candidate.ExtractedAmount);
        Assert.Equal(Source().Reference.DocumentVersionId, confirmed.DocumentVersionId);
        Assert.Throws<ArgumentException>(() => SalarySlipReviewRules.Confirm(candidate, "XXX", 1));
        Assert.False(SalarySlipReviewRules.Valid(confirmed with { EffectiveDate = new DateOnly(2024, 2, 28) }));
    }

    [Fact]
    public async Task LabelledPayrollPeriodRequiresASalaryTitleAndRejectsConflicts()
    {
        var candidate = Assert.Single((await Extract(
            "SALARY SLIP|Payroll Period: April 2024|Net Pay: 1200")).SalaryCandidates);
        Assert.Equal(new DateOnly(2024, 4, 30), candidate.EffectiveDate);
        Assert.Null(candidate.PaymentDate);
        await Assert.ThrowsAsync<DocumentRecognitionException>(() =>
            Extract("Payslip for the month of April 2024|Pay Period: May 2024|Net Pay: 1200"));
        await Assert.ThrowsAsync<DocumentRecognitionException>(() =>
            Extract("INVOICE|Pay Period: April 2024|Net Pay: 1200"));
    }

    [Fact]
    public async Task ExplicitPaymentDateIsDistinctFromThePayrollPeriod()
    {
        var candidate = Assert.Single((await Extract(
            "Payslip for the month of February 2024|Payment Date: 2024-03-04|Net Pay: USD 1200")).SalaryCandidates);
        Assert.Equal(new DateOnly(2024, 3, 4), candidate.PaymentDate);
        Assert.Equal(candidate.PaymentDate, candidate.EffectiveDate);
        Assert.Equal(new DateOnly(2024, 2, 29), candidate.PeriodEnd);
        Assert.Equal("PAYMENT_DATE", candidate.DateBasis);
    }

    [Theory]
    [InlineData("Gross Pay: 60000|Year To Date Net Pay: 90000")]
    [InlineData("Net Pay: 12O00")]
    [InlineData("Net Pay: 12000|Net Salary: 13000")]
    [InlineData("Net Pay: -12000")]
    public async Task MissingAmbiguousOrUncertainAmountsAreNeverInvented(string fields)
    {
        await Assert.ThrowsAsync<DocumentRecognitionException>(() =>
            Extract("Payslip for the month of January 2025|" + fields));
    }

    [Fact]
    public async Task LegacyExtractionCannotSilentlyConvertReviewCandidatesIntoFacts()
    {
        var extractor = new SalarySlipPngExtractor(new Recognizer("Payslip for the month of January 2025|Net Pay: 1000"));
        await Assert.ThrowsAsync<DocumentRecognitionException>(() => extractor.ExtractAsync(Source(), "processing-review", default));
    }
}
