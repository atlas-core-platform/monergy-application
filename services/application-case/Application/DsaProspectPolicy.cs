using System.Net.Mail;
using Monergy.Platform;

namespace Monergy.Services.ApplicationCase.Application;

// A prospect is contact-intake data, never a tenant principal, Customer owner,
// Consent grant, or authority to send an invitation or use financial resources.
public sealed record DsaProspectSubmission(
    string OperationId,
    string DisplayName,
    string ContactEmail,
    bool ContactPurposeAcknowledged);

public sealed record ValidatedDsaProspect(
    string OperationId,
    string DisplayName,
    string ContactEmail);

// The verified lifecycle is advanced only after the authoritative C&I owner
// supplies evidence. An untrusted DSA request can never attest email possession.
public enum ProspectState
{
    Draft,
    Invited,
    PendingVerification,
    SetupPending,
    Active,
    Cancelled,
    Expired
}

public enum ProspectTransitionAuthority
{
    Dsa,
    CustomerIdentity
}

public static class DsaProspectPolicy
{
    public static ValidatedDsaProspect Validate(
        CaseActorContext context, DsaProspectSubmission request)
    {
        RequireDsa(context);

        if (request is null ||
            request.OperationId is null ||
            request.OperationId.Length != 32 ||
            request.OperationId.Any(character => !char.IsAsciiHexDigitLower(character)))
            throw new ApplicationCaseException("PROSPECT_OPERATION_INVALID", 400);

        var suppliedName = request.DisplayName;
        var name = suppliedName?.Trim();
        if (string.IsNullOrEmpty(name) || name.Length > 120 ||
            name.Any(char.IsControl) || name != suppliedName)
            throw new ApplicationCaseException("PROSPECT_NAME_INVALID", 400);

        var suppliedEmail = request.ContactEmail;
        var email = suppliedEmail?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(email) || email.Length > 320 ||
            suppliedEmail is null || suppliedEmail != suppliedEmail.Trim() ||
            email.Any(char.IsControl) || email.Any(char.IsWhiteSpace) ||
            !MailAddress.TryCreate(email, out var parsed) || parsed.Address != email ||
            email.Count(character => character == '@') != 1)
            throw new ApplicationCaseException("PROSPECT_EMAIL_INVALID", 400);

        // This is only an acknowledgement of the contact purpose. It is not
        // a legal agreement, marketing opt-in, email verification, or Consent.
        if (!request.ContactPurposeAcknowledged)
            throw new ApplicationCaseException("PROSPECT_CONTACT_PURPOSE_REQUIRED", 400);

        return new(request.OperationId, name, email);
    }

    public static void RequireDsa(CaseActorContext context)
    {
        if (context.CapabilityId != AssistanceCaseApplication.DsaCapability ||
            context.CustomerId is not null ||
            !TenantAccessClient.Identifier(context.TenantId, 64) ||
            !TenantAccessClient.Identifier(context.ActorId, 128) ||
            context.PolicyVersion < 1 || context.SubjectVersion < 1)
            throw new ApplicationCaseException("PROSPECT_DSA_AUTHORITY_REQUIRED", 403);
    }

    public static ProspectState Transition(
        ProspectState current,
        ProspectState target,
        ProspectTransitionAuthority authority,
        bool verifiedRecipientEvidence = false,
        bool activatedCustomerOwnerEvidence = false)
    {
        if (!Enum.IsDefined(current) || !Enum.IsDefined(target) ||
            !Enum.IsDefined(authority))
            throw new ApplicationCaseException("PROSPECT_STATE_INVALID", 400);

        if (current is ProspectState.Cancelled or ProspectState.Expired or ProspectState.Active)
            throw new ApplicationCaseException("PROSPECT_TERMINAL", 409);

        if (target == ProspectState.Cancelled)
            return ProspectState.Cancelled;

        // Cancellation is the only DSA-controlled transition after creation.
        if (authority != ProspectTransitionAuthority.CustomerIdentity)
            throw new ApplicationCaseException("PROSPECT_IDENTITY_OWNER_REQUIRED", 403);

        if (target == ProspectState.Expired)
            return ProspectState.Expired;

        var allowed = (current, target) switch
        {
            (ProspectState.Draft, ProspectState.Invited) => true,
            (ProspectState.Invited, ProspectState.PendingVerification) => true,
            (ProspectState.PendingVerification, ProspectState.SetupPending) =>
                verifiedRecipientEvidence,
            (ProspectState.SetupPending, ProspectState.Active) =>
                verifiedRecipientEvidence && activatedCustomerOwnerEvidence,
            _ => false,
        };

        if (!allowed)
            throw new ApplicationCaseException("PROSPECT_TRANSITION_DENIED", 409);
        return target;
    }
}
