using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Monergy.Contracts;
using Monergy.Services.DocumentIntelligence.Application;

namespace Monergy.Services.DocumentIntelligence.Infrastructure;

// Only a labelled net-pay figure is eligible. Periods, dates and currency evidence remain distinct.
internal static class SalarySlipReviewPolicy
{
    private static Regex Pattern(string pattern) => new(pattern,
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.NonBacktracking, TimeSpan.FromMilliseconds(100));
    private static readonly Regex Heading = Pattern(@"^(?:PAY\s*SLIP|SALARY\s+SLIP)\s+FOR\s+THE\s+MONTH\s+OF\s+(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<year>(?:19|20)[0-9]{2})$");
    private static readonly Regex Period = Pattern(@"^(?:PAY|PAYROLL)\s+PERIOD\s*:\s*(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<year>(?:19|20)[0-9]{2})$");
    private static readonly Regex PlainTitle = Pattern(@"^(?:PAY\s*SLIP|SALARY\s+SLIP)$");
    private static readonly Regex Net = Pattern(@"^(?:Net\s+Pay|Net\s+Salary|Take\s+Home\s+Pay)(?:\s*:\s*|\s+)(?<value>.+)$");
    private static readonly Regex PayDate = Pattern(@"^(?:Pay|Payment)\s+Date\s*:\s*(?<date>.+)$");
    private static readonly Regex Money = Pattern(@"^(?:(?<before>INR|USD|EUR|GBP|CAD|AUD|SGD|AED|₹|€|\$|£)\s*)?(?<amount>(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})*,[0-9]{3}|[0-9]+)(?:\.[0-9]{1,2})?)(?:\s*(?<after>INR|USD|EUR|GBP|CAD|AUD|SGD|AED|₹|€|\$|£))?$");
    private static readonly Regex Code = Pattern(@"\b(?:INR|USD|EUR|GBP|CAD|AUD|SGD|AED)\b");
    private static readonly HashSet<string> Supported = new(StringComparer.Ordinal) { "INR", "USD", "EUR", "GBP", "CAD", "AUD", "SGD", "AED" };
    internal static bool IsSupportedCurrency(string? value) => value is not null && Supported.Contains(value);

    internal static (string? Currency, string Basis) ResolveCurrency(
        string? explicitCode, string? symbol, IEnumerable<string> contextCodes, string? trustedDefault)
    {
        var code = explicitCode?.ToUpperInvariant();
        var symbolCode = symbol switch { "₹" => "INR", "€" => "EUR", _ => null };
        var context = contextCodes.Select(x => x.ToUpperInvariant()).Where(Supported.Contains).Distinct(StringComparer.Ordinal).ToArray();
        if (code is not null && !Supported.Contains(code) || context.Length > 1 ||
            code is not null && symbolCode is not null && code != symbolCode ||
            code is not null && context.Any(x => x != code) ||
            symbolCode is not null && context.Any(x => x != symbolCode))
            return (null, "CONFLICT");
        if (code is not null) return (code, "DOCUMENT_CODE");
        if (symbolCode is not null) return (symbolCode, "SYMBOL");
        if (context.Length == 1) return (context[0], "CONTEXT");
        if (IsSupportedCurrency(trustedDefault)) return (trustedDefault, "DEFAULT");
        return (null, "UNRESOLVED");
    }

    internal static SalarySlipReviewCandidate? TryCreate(EvidenceContent content, string processingId, string tsv)
    {
        var lines = FinancialDocumentOcrClassifier.ParseTsv(tsv);
        var headings = lines.Select(line => (Line: line, Match: Heading.Match(line.Text))).Where(x => x.Match.Success).ToArray();
        var periods = lines.Select(line => (Line: line, Match: Period.Match(line.Text))).Where(x => x.Match.Success).ToArray();
        var plainTitles = lines.Where(line => PlainTitle.IsMatch(line.Text)).ToArray();
        if (headings.Length == 0 && (periods.Length == 0 || plainTitles.Length == 0)) return null;
        if (headings.Length > 1 || periods.Length > 1 ||
            headings.Length == 0 && (plainTitles.Length != 1 || plainTitles[0].Number > 10) ||
            headings.Length == 1 && headings[0].Line.Number > 10 ||
            headings.Length == 1 && periods.Length == 1 &&
                (!string.Equals(headings[0].Match.Groups["month"].Value, periods[0].Match.Groups["month"].Value, StringComparison.OrdinalIgnoreCase) ||
                 headings[0].Match.Groups["year"].Value != periods[0].Match.Groups["year"].Value))
            throw new DocumentRecognitionException(DocumentRecognitionFailure.Unclassified);
        var classification = ClassificationRules.Classify(lines.Select(x => (x.Text, x.Confidence)).ToArray());
        if (classification.Class != "SALARY_SLIP")
            throw new DocumentRecognitionException(classification.Reason == "LOW_CONFIDENCE" ? DocumentRecognitionFailure.LowConfidence : DocumentRecognitionFailure.Unclassified);
        var heading = headings.Length == 1 ? headings[0] : periods[0];
        var month = DateTime.ParseExact(heading.Match.Groups["month"].Value, "MMMM", CultureInfo.InvariantCulture, DateTimeStyles.None).Month;
        var year = int.Parse(heading.Match.Groups["year"].Value, CultureInfo.InvariantCulture);
        var start = new DateOnly(year, month, 1);
        var end = new DateOnly(year, month, DateTime.DaysInMonth(year, month));
        var nets = lines.Select(line => (Line: line, Match: Net.Match(line.Text))).Where(x => x.Match.Success).ToArray();
        if (nets.Length != 1) throw new DocumentRecognitionException(DocumentRecognitionFailure.Incomplete);
        var net = nets[0];
        var money = Money.Match(net.Match.Groups["value"].Value.Trim());
        if (!money.Success || money.Groups["before"].Success && money.Groups["after"].Success ||
            !decimal.TryParse(money.Groups["amount"].Value.Replace(",", "", StringComparison.Ordinal),
                NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var amount) || amount < 0)
            throw new DocumentRecognitionException(DocumentRecognitionFailure.Incomplete);
        var dateLines = lines.Select(line => PayDate.Match(line.Text)).Where(x => x.Success).ToArray();
        DateOnly? payment = null;
        if (dateLines.Length > 1) throw new DocumentRecognitionException(DocumentRecognitionFailure.Incomplete);
        if (dateLines.Length == 1)
        {
            if (!DateOnly.TryParseExact(dateLines[0].Groups["date"].Value.Trim(), ["yyyy-MM-dd", "d MMM yyyy", "dd MMM yyyy", "d MMMM yyyy", "dd MMMM yyyy"],
                CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed))
                throw new DocumentRecognitionException(DocumentRecognitionFailure.Incomplete);
            payment = parsed;
        }
        var token = money.Groups["before"].Success ? money.Groups["before"].Value : money.Groups["after"].Value;
        var tokenUpper = token.ToUpperInvariant();
        var explicitCode = Supported.Contains(tokenUpper) ? tokenUpper : null;
        var symbol = explicitCode is null && token.Length > 0 ? token : null;
        var context = lines.Where(x => x.Text.StartsWith("Currency:", StringComparison.OrdinalIgnoreCase))
            .SelectMany(x => Code.Matches(x.Text).Select(m => m.Value)).ToArray();
        var resolution = ResolveCurrency(explicitCode, symbol, context, null);
        // Other explicit currency labels are document context and always require confirmation.
        var identity = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{content.Reference.DocumentVersionId}|{processingId}|salary-slip:review-net-pay/1")));
        return new("sf-" + identity[..24], content.Reference.CustomerId, amount, resolution.Currency, resolution.Basis,
            payment ?? end, payment.HasValue ? "PAYMENT_DATE" : "PAYROLL_PERIOD_END", start, end, payment,
            $"Salary slip OCR: page 1, line {net.Line.Number}", Math.Min(heading.Line.Confidence, net.Line.Confidence) / 100m,
            content.Reference.EvidenceId, content.Reference.DocumentVersionId, "salary-slip-review/1.0.0");
    }
}
