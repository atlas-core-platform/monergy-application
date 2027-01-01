using System.Security.Cryptography;
using System.Text;
using Monergy.Contracts;
using Monergy.Services.FinancialProfile.Application;

namespace Monergy.Services.FinancialProfile.Infrastructure;

public sealed class InMemoryFinancialProfileRepository : IFinancialProfileRepository
{
    public string AdapterKind => "IN_MEMORY_REFERENCE";

    private readonly object sync = new();
    private readonly Dictionary<string, FinancialFactRecord> factsByBusinessKey = new(StringComparer.Ordinal);
    private readonly Dictionary<string, FinancialFactRecord> factsById = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<FinancialFactRecord>> factHistory = new(StringComparer.Ordinal);
    private readonly Dictionary<string, FinancialProfileRecord> profiles = new(StringComparer.Ordinal);
    private readonly Dictionary<string, FinancialProvenance> provenance = new(StringComparer.Ordinal);
    private readonly Dictionary<FinancialNormalizationIdentity, FinancialNormalizationSave> idempotency = [];
    private readonly Dictionary<FinancialNormalizationIdentity, string> idempotencyPayloads = [];
    private readonly List<object> outbox = [];
    private readonly HashSet<string> dispatchedAuditEvents = new(StringComparer.Ordinal);

    public Task<FinancialNormalizationSave> NormalizeAsync(
        FinancialNormalizationIdentity idempotencyIdentity,
        ContractRequest<NormalizeSourceFacts> request,
        FinancialProfileChangeTransition profileChange,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (sync)
        {
            var payloadSignature = FinancialNormalizationIdentity.PayloadSignature(request.Payload);
            if (idempotency.TryGetValue(idempotencyIdentity, out var prior))
            {
                if (!string.Equals(idempotencyPayloads[idempotencyIdentity], payloadSignature, StringComparison.Ordinal))
                {
                    throw new InvalidOperationException("Idempotency key conflict.");
                }

                return Task.FromResult(prior with { Persisted = false });
            }

            if (profiles.TryGetValue(request.Payload.FinancialProfileId, out var currentProfile) &&
                !string.Equals(currentProfile.CustomerId, request.Payload.CustomerId, StringComparison.Ordinal))
            {
                throw new InvalidOperationException("Financial Profile ownership conflict.");
            }

            // A source keeps its reviewed canonical type across operation IDs and later revisions.
            var incomingTypes = request.Payload.Facts.GroupBy(fact => fact.SourceFactId, StringComparer.Ordinal);
            if (incomingTypes.Any(group => group.Select(fact => fact.FactType).Distinct(StringComparer.Ordinal).Count() > 1))
                throw new InvalidOperationException("Source fact type conflict.");
            var sourceTypes = incomingTypes.ToDictionary(group => group.Key, group => group.First().FactType, StringComparer.Ordinal);
            if (factHistory.Values.SelectMany(history => history).Any(fact =>
                    fact.FinancialProfileId == request.Payload.FinancialProfileId &&
                    fact.CustomerId == request.Payload.CustomerId &&
                    sourceTypes.TryGetValue(fact.SourceFactId, out var incomingType) && incomingType != fact.FactType))
                throw new InvalidOperationException("Source fact type conflict.");

            var savedFacts = new List<FinancialFactRecord>();
            var savedProvenance = new List<FinancialProvenance>();
            var events = new List<object>();
            var createdFactIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var source in request.Payload.Facts)
            {
                var key = BusinessKey(request.Payload.FinancialProfileId, source.FactType, source.Label);
                var exists = factsByBusinessKey.TryGetValue(key, out var current);
                var revision = exists ? current!.Revision + 1 : 1;
                var factId = exists ? current!.FinancialFactId : StableId("ff", key);
                var provenanceId = StableId(
                    "fpv",
                    $"{factId}|{source.SourceFactId}|{request.Payload.NormalizationVersion}|{revision}");
                var fact = new FinancialFactRecord(
                    factId,
                    request.Payload.FinancialProfileId,
                    request.Payload.CustomerId,
                    source.FactType,
                    source.Label,
                    source.CandidateValue,
                    source.Currency,
                    source.EffectiveDate,
                    revision,
                    provenanceId,
                    source.SourceFactId);
                var lineage = new FinancialProvenance(
                    provenanceId,
                    factId,
                    request.Payload.CustomerId,
                    source.EvidenceId,
                    source.DocumentVersionId,
                    source.SourceFactId,
                    source.ExtractionVersion,
                    source.ValidationVersion,
                    request.Payload.NormalizationVersion,
                    request.Security.Actor.ActorId,
                    request.Security.Workload.WorkloadIdentityId,
                    profileChange.OccurredAt,
                    request.CorrelationId,
                    request.CausationId)
                { SalaryReview = source.SalaryReview };
                savedFacts.Add(fact);
                savedProvenance.Add(lineage);
                if (!exists)
                {
                    createdFactIds.Add(factId);
                }

                var contractId = exists ? "CID-035" : "CID-034";
                var eventName = exists ? Vs02ContractNames.FinancialFactUpdated : Vs02ContractNames.FinancialFactCreated;
                events.Add(new DomainEvent<FinancialFactChangedPayload>(
                    contractId,
                    $"evt-financial-{factId}-{revision}",
                    eventName,
                    ContractGuard.CurrentVersion,
                    profileChange.OccurredAt,
                    request.CorrelationId,
                    request.RequestId,
                    "Financial Profile Service",
                    "financial-fact",
                    factId,
                    new FinancialFactChangedPayload(
                        fact.FinancialProfileId,
                        fact.FinancialFactId,
                        fact.FactType,
                        profileChange.OccurredAt,
                        fact.FinancialProvenanceId,
                        revision)));
            }

            var profileRevision = currentProfile?.Revision + 1 ?? 1;
            var replacementIds = savedFacts.Select(fact => fact.FinancialFactId).ToHashSet(StringComparer.Ordinal);
            var currentFacts = factsById.Values
                .Where(fact => string.Equals(fact.FinancialProfileId, request.Payload.FinancialProfileId, StringComparison.Ordinal) &&
                               !replacementIds.Contains(fact.FinancialFactId))
                .Concat(savedFacts)
                .OrderBy(fact => fact.FactType, StringComparer.Ordinal)
                .ThenBy(fact => fact.FinancialFactId, StringComparer.Ordinal)
                .ToArray();
            var profile = new FinancialProfileRecord(
                request.Payload.FinancialProfileId,
                request.Payload.CustomerId,
                profileRevision,
                profileChange.OccurredAt,
                currentFacts);
            events.Add(profileChange.CreateEvent(profile, savedFacts));

            foreach (var fact in savedFacts)
            {
                var key = BusinessKey(fact.FinancialProfileId, fact.FactType, fact.Label);
                factsByBusinessKey[key] = fact;
                factsById[fact.FinancialFactId] = fact;
                if (!factHistory.TryGetValue(fact.FinancialFactId, out var history))
                {
                    history = [];
                    factHistory.Add(fact.FinancialFactId, history);
                }

                history.Add(fact);
            }

            foreach (var lineage in savedProvenance)
            {
                provenance.Add(lineage.FinancialProvenanceId, lineage);
            }

            profiles[profile.FinancialProfileId] = profile;
            outbox.AddRange(events);
            var result = new FinancialNormalizationSave(savedFacts, savedProvenance, events, profile, createdFactIds, true);
            idempotency.Add(idempotencyIdentity, result);
            idempotencyPayloads.Add(idempotencyIdentity, payloadSignature);
            return Task.FromResult(result);
        }
    }

    public Task<FinancialProfileRecord?> GetProfileAsync(string financialProfileId, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (sync)
        {
            profiles.TryGetValue(financialProfileId, out var value);
            return Task.FromResult(value);
        }
    }

    public Task<FinancialFactRecord?> GetFactAsync(
        string financialFactId,
        int? revision,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (sync)
        {
            if (revision is null)
            {
                factsById.TryGetValue(financialFactId, out var current);
                return Task.FromResult(current);
            }
            var value = factHistory.TryGetValue(financialFactId, out var history)
                ? history.SingleOrDefault(item => item.Revision == revision.Value)
                : null;
            return Task.FromResult(value);
        }
    }

    public Task<FinancialProvenance?> GetProvenanceAsync(string provenanceId, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (sync)
        {
            provenance.TryGetValue(provenanceId, out var value);
            return Task.FromResult(value);
        }
    }

    public Task<IReadOnlyList<AuditableEvent>> PendingAuditEventsAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (sync)
        {
            IReadOnlyList<AuditableEvent> events = outbox
                .OfType<DomainEvent<FinancialFactChangedPayload>>()
                .Where(source => !dispatchedAuditEvents.Contains(source.EventId))
                .Select(source => new AuditableEvent(
                    source.ContractId,
                    source.EventId,
                    source.EventName,
                    source.EventVersion,
                    source.OccurredAt,
                    source.CorrelationId,
                    source.CausationId,
                    source.Producer,
                    source.SubjectType,
                    source.SubjectId))
                .ToArray();
            return Task.FromResult(events);
        }
    }

    public Task MarkAuditEventDispatchedAsync(
        string eventId,
        DateTimeOffset dispatchedAt,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (sync)
        {
            if (!outbox.OfType<DomainEvent<FinancialFactChangedPayload>>().Any(source => source.EventId == eventId))
                throw new InvalidOperationException("Financial Profile audit event was not found.");
            dispatchedAuditEvents.Add(eventId);
            return Task.CompletedTask;
        }
    }

    public IReadOnlyList<object> DrainOutbox()
    {
        lock (sync)
        {
            var drained = outbox.ToArray();
            outbox.Clear();
            return drained;
        }
    }

    public IReadOnlyList<FinancialFactRecord> ReadFactHistory(string financialFactId)
    {
        lock (sync)
        {
            return factHistory.TryGetValue(financialFactId, out var history) ? history.ToArray() : [];
        }
    }

    private static string BusinessKey(string profileId, string factType, string label) =>
        $"{profileId}|{factType}|{label}";

    private static string StableId(string prefix, string value)
    {
        var digest = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
        return $"{prefix}-{digest[..24]}";
    }
}
