using Microsoft.AspNetCore.Http;
using Monergy.Platform;

namespace Monergy.Services.CustomerIdentity.Application;

// A Tenant Administrator may complete an already-provisioned Customer identity,
// but cannot impersonate the person, accept legal terms or grant financial access.
public sealed record ExistingCustomerLinkRequest(string OperationId, string ActorId, string DisplayName);
public sealed record ExistingCustomerLinkReceipt(
    string TenantId, string CustomerId, string ActorId, string Email, string DisplayName,
    string OperationId, string RecordedBy, long PolicyVersion, DateTimeOffset RecordedAt);
public sealed record EligibleCustomerMember(string ActorId, string Email, long PolicyVersion);

public interface IExistingCustomerEligibility
{
    Task<EligibleCustomerMember> RequireAsync(HttpContext http, TenantAdminContext admin,
        string actorId, CancellationToken ct);
}
public interface IExistingCustomerLinkRepository
{
    Task<ExistingCustomerLinkReceipt> CreateAsync(string tenant, string administrator,
        EligibleCustomerMember member, ExistingCustomerLinkRequest request, CancellationToken ct);
}
public static class ExistingCustomerOnboarding
{
    public static void Validate(ExistingCustomerLinkRequest request)
    {
        if (!Guid.TryParseExact(request.OperationId, "N", out _) ||
            request.OperationId.Any(c => c is >= 'A' and <= 'F') ||
            !TenantAccessClient.Identifier(request.ActorId, 128) ||
            string.IsNullOrWhiteSpace(request.DisplayName) ||
            request.DisplayName != request.DisplayName.Trim() ||
            request.DisplayName.Length > 120 ||
            request.DisplayName.Any(char.IsControl))
            throw new TenantBoundaryException("CUSTOMER_LINK_REQUEST_INVALID", 400);
    }
}
