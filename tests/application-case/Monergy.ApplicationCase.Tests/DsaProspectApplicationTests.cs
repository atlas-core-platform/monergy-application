using Monergy.Services.ApplicationCase.Application;
using Xunit;

namespace Monergy.ApplicationCase.Tests;

public sealed class DsaProspectApplicationTests
{
    private static readonly CaseActorContext Dsa = new("T001", "D300", null, 2, 3,
        AssistanceCaseApplication.DsaCapability);

    [Fact]
    public async Task DsaRecordsAndListsOnlyOwnProspectsWithIdempotentReplay()
    {
        using var owner = new DsaProspectApplication(new FixedClock());
        var request = new DsaProspectSubmission(new string('a', 32), "New Customer",
            "new.customer@example.test", true);
        var created = await owner.CreateAsync(Dsa, request, _ => Task.FromResult(Dsa), default);
        var replay = await owner.CreateAsync(Dsa, request,
            _ => throw new InvalidOperationException("must not reconfirm replay"), default);

        Assert.Equal(created, replay);
        var conflict = await Assert.ThrowsAsync<ApplicationCaseException>(() => owner.CreateAsync(Dsa,
            request with { DisplayName = "Changed Customer" }, _ => Task.FromResult(Dsa), default));
        Assert.Equal("PROSPECT_OPERATION_REUSE_CONFLICT", conflict.Code);
        Assert.Equal("Draft", created.State);
        Assert.True(created.OriginatedByMe);
        Assert.Single(await owner.ListAsync(Dsa, default));
        Assert.Empty(await owner.ListAsync(Dsa with { ActorId = "D301" }, default));
    }

    [Fact]
    public async Task DuplicateEmailAndChangedAuthorityFailClosed()
    {
        using var owner = new DsaProspectApplication(new FixedClock());
        await owner.CreateAsync(Dsa, new(new string('a', 32), "First", "same@example.test", true),
            _ => Task.FromResult(Dsa), default);
        var duplicate = await Assert.ThrowsAsync<ApplicationCaseException>(() => owner.CreateAsync(Dsa,
            new(new string('b', 32), "Second", "SAME@example.test", true), _ => Task.FromResult(Dsa), default));
        Assert.Equal("PROSPECT_EMAIL_ALREADY_RECORDED", duplicate.Code);
        var changed = await Assert.ThrowsAsync<ApplicationCaseException>(() => owner.CreateAsync(Dsa,
            new(new string('c', 32), "Third", "third@example.test", true),
            _ => Task.FromResult(Dsa with { SubjectVersion = 4 }), default));
        Assert.Equal("PROSPECT_AUTHORITY_CHANGED", changed.Code);
    }

    [Fact]
    public async Task CustomerOrWrongRoleCannotRecordOrListProspects()
    {
        using var owner = new DsaProspectApplication(new FixedClock());
        var request = new DsaProspectSubmission(new string('a', 32), "Customer", "customer@example.test", true);
        var customer = Dsa with { CustomerId = "C001", CapabilityId = AssistanceCaseApplication.CustomerCapability };
        var create = await Assert.ThrowsAsync<ApplicationCaseException>(() => owner.CreateAsync(customer, request,
            _ => Task.FromResult(customer), default));
        var list = await Assert.ThrowsAsync<ApplicationCaseException>(() => owner.ListAsync(customer, default));
        Assert.Equal("PROSPECT_DSA_AUTHORITY_REQUIRED", create.Code);
        Assert.Equal("PROSPECT_DSA_AUTHORITY_REQUIRED", list.Code);
    }

    [Fact]
    public async Task ConcurrentSameOperationReturnsOneProspectAndOneStableReceipt()
    {
        using var owner = new DsaProspectApplication(new FixedClock());
        var request = new DsaProspectSubmission(new string('d', 32), "Concurrent Customer",
            "concurrent.customer@example.test", true);

        var results = await Task.WhenAll(Enumerable.Range(0, 8)
            .Select(_ => owner.CreateAsync(Dsa, request, _ => Task.FromResult(Dsa), default)));

        Assert.All(results, result => Assert.Equal(results[0], result));
        Assert.Single(await owner.ListAsync(Dsa, default));
    }

    [Fact]
    public async Task ConcurrentDistinctOperationsForOneEmailCreateExactlyOneProspect()
    {
        using var owner = new DsaProspectApplication(new FixedClock());
        var requests = new[]
        {
            new DsaProspectSubmission(new string('e', 32), "Concurrent Customer",
                "one.email@example.test", true),
            new DsaProspectSubmission(new string('f', 32), "Concurrent Customer",
                "one.email@example.test", true),
        };

        var outcomes = await Task.WhenAll(requests.Select(async request =>
        {
            try
            {
                _ = await owner.CreateAsync(Dsa, request, _ => Task.FromResult(Dsa), default);
                return "Created";
            }
            catch (ApplicationCaseException failure) { return failure.Code; }
        }));

        Assert.Equal(1, outcomes.Count(value => value == "Created"));
        Assert.Equal(1, outcomes.Count(value => value == "PROSPECT_EMAIL_ALREADY_RECORDED"));
        Assert.Single(await owner.ListAsync(Dsa, default));
    }

    private sealed class FixedClock : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(2026, 12, 4, 8, 0, 0, TimeSpan.Zero);
    }
}
