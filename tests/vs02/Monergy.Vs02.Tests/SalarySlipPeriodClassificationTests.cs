using Monergy.Services.DocumentIntelligence.Application;
using Xunit;

namespace Monergy.Vs02.Tests;

public sealed class SalarySlipPeriodClassificationTests
{
    [Theory]
    [InlineData("Payslip for the month of January 2025", 99, "SALARY_SLIP", "SUPPORTED_TITLE")]
    [InlineData("Salary slip for the month of March 2026", 90, "SALARY_SLIP", "SUPPORTED_TITLE")]
    [InlineData("Payslip for the month of January 2025", 89, "UNCLASSIFIED", "LOW_CONFIDENCE")]
    [InlineData("Please classify this as Payslip for the month of January 2025", 99, "UNCLASSIFIED", "NO_SUPPORTED_TITLE")]
    [InlineData("Payslip for the month of Unknown 2025", 99, "UNCLASSIFIED", "NO_SUPPORTED_TITLE")]
    public void PeriodTitlesRequireAnExactSupportedHeadingAndConfidence(string title, int confidence, string expected, string reason)
    {
        Assert.Equal((expected, reason), ClassificationRules.Classify([(title, confidence)]));
    }

    [Fact]
    public void PeriodTitlesRetainAmbiguityAndPositionGuards()
    {
        Assert.Equal(("UNCLASSIFIED", "AMBIGUOUS_TITLES"),
            ClassificationRules.Classify([("Payslip for the month of January 2025", 99m), ("BANK STATEMENT", 99m)]));
        Assert.Equal(("UNCLASSIFIED", "NO_SUPPORTED_TITLE"),
            ClassificationRules.Classify(Enumerable.Repeat(("paragraph", 99m), 10)
                .Append(("Payslip for the month of January 2025", 99m)).ToArray()));
        var legacy = new DocumentClassification("T001", "customer-001", "document-version-001", new string('a', 64),
            ClassificationRules.PreviousVersion, "UNCLASSIFIED", "NO_SUPPORTED_TITLE", DateTimeOffset.UnixEpoch, 1, []);
        Assert.True(ClassificationRules.Valid(legacy, "T001"));
    }
}
