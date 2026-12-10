using Monergy.Services.ApplicationCase.Application;
using Xunit;

namespace Monergy.ApplicationCase.Tests;

public sealed class DsaProspectPolicyTests
{
    private const string Operation = "11111111111111111111111111111111";

    private static CaseActorContext Dsa() =>
        new("T001", "D300", null, 3, 7, AssistanceCaseApplication.DsaCapability);

    private static DsaProspectSubmission Submission() =>
        new(Operation, "Potential Customer", "person@example.test", true);

    [Fact]
    public void ValidDraftDoesNotProduceAnyCustomerOrConsentAuthority()
    {
        var valid = DsaProspectPolicy.Validate(Dsa(),
            Submission() with { ContactEmail = "PERSON@EXAMPLE.TEST" });
        Assert.Equal("person@example.test", valid.ContactEmail);
        Assert.Equal("Potential Customer", valid.DisplayName);
        Assert.Equal(Operation, valid.OperationId);
        Assert.DoesNotContain("customer", valid.GetType().GetProperties()
            .Select(property => property.Name.ToLowerInvariant()));
    }

    [Fact]
    public void WrongRoleTenantOrCustomerPrincipalFailsClosed()
    {
        var contexts = new[]
        {
            Dsa() with { CapabilityId = AssistanceCaseApplication.CustomerCapability },
            Dsa() with { CustomerId = "C001" },
            Dsa() with { TenantId = "other tenant" },
            Dsa() with { ActorId = "bad actor" },
            Dsa() with { SubjectVersion = 0 },
        };
        foreach (var context in contexts)
            Assert.Equal("PROSPECT_DSA_AUTHORITY_REQUIRED",
                Assert.Throws<ApplicationCaseException>(() =>
                    DsaProspectPolicy.Validate(context, Submission())).Code);
    }

    [Theory]
    [InlineData("bad-id", "Potential Customer", "person@example.test", true)]
    [InlineData(Operation, "", "person@example.test", true)]
    [InlineData(Operation, " Potential Customer", "person@example.test", true)]
    [InlineData(Operation, "Potential Customer", "person@example.test ", true)]
    [InlineData(Operation, "Potential Customer", "person@@example.test", true)]
    [InlineData(Operation, "Potential Customer", "other person@example.test", true)]
    [InlineData(Operation, "Potential Customer", "person@example.test", false)]
    public void InvalidIntakeNeverBecomesVerifiedProspect(string operation, string name,
        string email, bool acknowledged)
    {
        Assert.Equal(400, Assert.Throws<ApplicationCaseException>(() =>
            DsaProspectPolicy.Validate(Dsa(),
                new(operation, name, email, acknowledged))).Status);
    }

    [Fact]
    public void DsaCannotIssueInvitationsOrDeclareARecipientVerified()
    {
        foreach (var state in new[] { ProspectState.Invited, ProspectState.PendingVerification,
            ProspectState.SetupPending, ProspectState.Active })
            Assert.Equal("PROSPECT_IDENTITY_OWNER_REQUIRED",
                Assert.Throws<ApplicationCaseException>(() =>
                    DsaProspectPolicy.Transition(ProspectState.Draft, state,
                        ProspectTransitionAuthority.Dsa, true, true)).Code);
    }

    [Fact]
    public void IdentityOwnerMustProvideSeparateVerificationAndActivationEvidence()
    {
        var owner = ProspectTransitionAuthority.CustomerIdentity;
        Assert.Equal(ProspectState.Invited, DsaProspectPolicy.Transition(
            ProspectState.Draft, ProspectState.Invited, owner));
        Assert.Equal(ProspectState.PendingVerification, DsaProspectPolicy.Transition(
            ProspectState.Invited, ProspectState.PendingVerification, owner));

        Assert.Equal("PROSPECT_TRANSITION_DENIED",
            Assert.Throws<ApplicationCaseException>(() =>
                DsaProspectPolicy.Transition(ProspectState.PendingVerification,
                    ProspectState.SetupPending, owner)).Code);
        Assert.Equal(ProspectState.SetupPending, DsaProspectPolicy.Transition(
            ProspectState.PendingVerification, ProspectState.SetupPending, owner, true));
        Assert.Equal("PROSPECT_TRANSITION_DENIED",
            Assert.Throws<ApplicationCaseException>(() =>
                DsaProspectPolicy.Transition(ProspectState.SetupPending,
                    ProspectState.Active, owner, true)).Code);
        Assert.Equal(ProspectState.Active, DsaProspectPolicy.Transition(
            ProspectState.SetupPending, ProspectState.Active, owner, true, true));
    }

    [Fact]
    public void CancellationAndExpiryAreTerminal()
    {
        Assert.Equal(ProspectState.Cancelled, DsaProspectPolicy.Transition(
            ProspectState.Draft, ProspectState.Cancelled, ProspectTransitionAuthority.Dsa));
        Assert.Equal(ProspectState.Expired, DsaProspectPolicy.Transition(
            ProspectState.Invited, ProspectState.Expired, ProspectTransitionAuthority.CustomerIdentity));

        foreach (var state in new[] { ProspectState.Cancelled, ProspectState.Expired,
            ProspectState.Active })
            Assert.Equal("PROSPECT_TERMINAL",
                Assert.Throws<ApplicationCaseException>(() =>
                    DsaProspectPolicy.Transition(state, ProspectState.Invited,
                        ProspectTransitionAuthority.CustomerIdentity, true, true)).Code);
    }
}
