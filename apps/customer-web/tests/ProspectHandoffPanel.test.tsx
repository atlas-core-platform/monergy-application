import { FoundationProvider } from '@monergy/ui-foundation';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessApi } from '../src/access/accessApi';
import { ProspectHandoffPanel } from '../src/cases/ProspectHandoffPanel';

const api = () =>
  new AccessApi({
    tenantId: 'T001',
    actorId: 'A100',
    authenticationContextId: 'test-session',
    subjectVersion: 1,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  });
const binding = {
  prospectId: 'prospect-' + 'a'.repeat(24),
  bindingId: 'b'.repeat(32),
  actorId: 'A100',
  displayName: 'Synthetic prospect',
  state: 'Draft',
};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function mount(client: AccessApi) {
  render(
    <FoundationProvider appearance="midnight">
      <ProspectHandoffPanel api={client} />
    </FoundationProvider>,
  );
}
it('requires explicit confirmation of the selected binding before submitting', async () => {
  const client = api();
  const request = vi
    .spyOn(client, 'case')
    .mockResolvedValueOnce([binding])
    .mockResolvedValueOnce({ ...binding, state: 'Active' });
  mount(client);
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh handoffs' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm this prospect' });
  expect(confirm).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'This prospect belongs to me' }));
  fireEvent.click(confirm);
  expect(await screen.findByText('Your prospect handoff is confirmed.')).toBeVisible();
  expect(request).toHaveBeenLastCalledWith(
    'prospect-handoff/' + binding.prospectId + '/' + binding.bindingId + '/confirm',
    'POST',
    {},
  );
});
it('does not claim success for a mismatched receipt', async () => {
  const client = api();
  vi.spyOn(client, 'case')
    .mockResolvedValueOnce([binding])
    .mockResolvedValueOnce({ ...binding, actorId: 'other', state: 'Active' });
  mount(client);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh handoffs' }));
  const confirm = await screen.findByRole('button', { name: 'Confirm this prospect' });
  fireEvent.click(screen.getByRole('checkbox', { name: 'This prospect belongs to me' }));
  fireEvent.click(confirm);
  expect(await screen.findByText(/Confirmation was not completed/)).toBeVisible();
  expect(screen.queryByText('Your prospect handoff is confirmed.')).not.toBeInTheDocument();
});
it('rejects malformed owner responses without exposing confirmation actions', async () => {
  const client = api();
  vi.spyOn(client, 'case').mockResolvedValueOnce([{ ...binding, bindingId: 'invalid' }]);
  mount(client);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh handoffs' }));
  expect(await screen.findByText(/handoff could not be verified/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Confirm this prospect' })).not.toBeInTheDocument();
});
