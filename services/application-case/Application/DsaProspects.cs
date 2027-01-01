using System.Security.Cryptography;

namespace Monergy.Services.ApplicationCase.Application;

public sealed record DsaProspectView(
    string ProspectId,
    string DisplayName,
    string ContactEmail,
    string State,
    int Version,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    bool OriginatedByMe,
    string DataDurability, bool BindingPending = false);

public interface IDsaProspectApplication
{
    Task<DsaProspectView> CreateAsync(CaseActorContext before, DsaProspectSubmission request,
        Func<CancellationToken, Task<CaseActorContext>> confirm, CancellationToken ct);
    Task<IReadOnlyList<DsaProspectView>> ListAsync(CaseActorContext context, CancellationToken ct);
}

public sealed class DsaProspectApplication(TimeProvider clock) : IDsaProspectApplication, IDisposable
{
    private const string Durability = "Temporary data";
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly Dictionary<string, ProspectRecord> prospects = new(StringComparer.Ordinal);
    private readonly Dictionary<string, OperationReceipt> operations = new(StringComparer.Ordinal);

    public async Task<DsaProspectView> CreateAsync(CaseActorContext before, DsaProspectSubmission request,
        Func<CancellationToken, Task<CaseActorContext>> confirm, CancellationToken ct)
    {
        var value = DsaProspectPolicy.Validate(before, request);
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var operationKey = Key(before, value.OperationId);
            if (operations.TryGetValue(operationKey, out var replay))
            {
                if (replay.Fingerprint != Fingerprint(value))
                    throw new ApplicationCaseException("PROSPECT_OPERATION_REUSE_CONFLICT", 409);
                return View(Require(before.TenantId, replay.ProspectId), before.ActorId);
            }

            var duplicate = prospects.Values.SingleOrDefault(row => row.TenantId == before.TenantId &&
                row.ContactEmail == value.ContactEmail && row.State is not (ProspectState.Cancelled or ProspectState.Expired));
            if (duplicate is not null)
                throw new ApplicationCaseException("PROSPECT_EMAIL_ALREADY_RECORDED", 409);

            var current = await confirm(ct).ConfigureAwait(false);
            if (current != before) throw new ApplicationCaseException("PROSPECT_AUTHORITY_CHANGED", 409);
            var now = clock.GetUtcNow();
            var row = new ProspectRecord("prospect-" + Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(12)),
                before.TenantId, before.ActorId, value.DisplayName, value.ContactEmail, ProspectState.Draft, 1, now, now);
            prospects.Add(row.ProspectId, row);
            operations.Add(operationKey, new(row.ProspectId, Fingerprint(value)));
            return View(row, before.ActorId);
        }
        finally { gate.Release(); }
    }

    public async Task<IReadOnlyList<DsaProspectView>> ListAsync(CaseActorContext context, CancellationToken ct)
    {
        DsaProspectPolicy.RequireDsa(context);
        await gate.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            return prospects.Values.Where(row => row.TenantId == context.TenantId && row.OriginatingDsaActorId == context.ActorId)
                .OrderByDescending(row => row.CreatedAt).Take(100).Select(row => View(row, context.ActorId)).ToArray();
        }
        finally { gate.Release(); }
    }

    private ProspectRecord Require(string tenant, string id) =>
        prospects.TryGetValue(id, out var row) && row.TenantId == tenant ? row :
            throw new ApplicationCaseException("PROSPECT_NOT_FOUND", 404);
    private static string Key(CaseActorContext context, string operation) =>
        context.TenantId + "\n" + context.ActorId + "\n" + operation;
    private static string Fingerprint(ValidatedDsaProspect value) => Convert.ToHexStringLower(
        SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(value.DisplayName + "\n" + value.ContactEmail)));
    private static DsaProspectView View(ProspectRecord row, string actor) => new(row.ProspectId,
        row.DisplayName, row.ContactEmail, row.State.ToString(), row.Version, row.CreatedAt, row.UpdatedAt,
        row.OriginatingDsaActorId == actor, Durability);
    public void Dispose() => gate.Dispose();
    private sealed record ProspectRecord(string ProspectId, string TenantId, string OriginatingDsaActorId,
        string DisplayName, string ContactEmail, ProspectState State, int Version,
        DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt);
    private sealed record OperationReceipt(string ProspectId, string Fingerprint);
}
