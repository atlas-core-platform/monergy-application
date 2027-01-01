using Monergy.Services.ApplicationCase;
using Monergy.Services.ApplicationCase.Application;
using Xunit;

namespace Monergy.ApplicationCase.Tests;

public sealed class ProspectHandoffPolicyTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);
    private static readonly CaseActorContext Customer = new("T001", "actor-1", "customer-1", 1, 1, "customer");
    private static readonly ProspectRecipientProof Proof = new("T001", "actor-1", "customer-1", Guid.NewGuid(), Now, "EMAIL");

    [Fact]
    public void ExactOwnerEvidenceIsAccepted() => ProspectHandoffPolicy.RequireProof(Customer, Proof, Now);

    [Theory]
    [InlineData("tenant")]
    [InlineData("actor")]
    [InlineData("customer")]
    [InlineData("missing-event")]
    [InlineData("missing-time")]
    [InlineData("future")]
    public void RejectsMismatchedOrMissingEvidence(string failure)
    {
        var proof = failure switch
        {
            "tenant" => Proof with { TenantId = "T002" },
            "actor" => Proof with { ActorId = "actor-2" },
            "customer" => Proof with { CustomerId = "customer-2" },
            "missing-event" => Proof with { VerificationId = Guid.Empty },
            "missing-time" => Proof with { VerifiedAt = default },
            _ => Proof with { VerifiedAt = Now.AddMinutes(1) },
        };
        var error = Assert.Throws<ApplicationCaseException>(() => ProspectHandoffPolicy.RequireProof(Customer, proof, Now));
        Assert.Equal(403, error.Status);
        Assert.Equal("PROSPECT_RECIPIENT_UNVERIFIED", error.Code);
    }

    [Fact]
    public void LocalTesterEvidenceRequiresExplicitLocalAuthorization()
    {
        var simulated = Proof with { VerificationKind = "LOCAL_TESTER" };
        Assert.Throws<ApplicationCaseException>(() => ProspectHandoffPolicy.RequireProof(Customer, simulated, Now));
        ProspectHandoffPolicy.RequireProof(Customer, simulated, Now, allowLocalTester: true);
        Assert.Throws<ApplicationCaseException>(() => ProspectHandoffPolicy.RequireProof(Customer,
            Proof with { VerificationKind = "UNKNOWN" }, Now, allowLocalTester: true));
    }

    [Fact]
    public void RejectsContextWithoutCustomerOwnership()
    {
        Assert.Throws<ApplicationCaseException>(() => ProspectHandoffPolicy.RequireProof(Customer with { CustomerId = null }, Proof, Now));
    }
}
