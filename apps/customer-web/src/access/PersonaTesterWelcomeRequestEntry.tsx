import { Alert, Button, Form, Input } from 'antd';
import { useEffect, useRef, useState } from 'react';

// This is a deliberately separate LOCAL/UAT tester action, not a public
// email-ownership lookup. A trusted operator supplies a protected tester
// capability locally; it is not persisted, logged, or passed in a URL.
interface Values {
  email: string;
  testerSecret: string;
}
interface Receipt {
  welcomePath: string;
  expiresAt: string;
}
const validDestination = (value: string) =>
  value.startsWith('/welcome#tenant=') &&
  !value.includes('://') &&
  !value.includes('\\') &&
  value.length < 512;

export function PersonaTesterWelcomeRequestEntry({
  tenantId,
  returnPath,
  mode = 'activation',
  onBack,
}: {
  tenantId: string;
  mode?: 'activation' | 'recovery';
  returnPath:
    | '/'
    | '/access'
    | '/advisor'
    | '/dsa'
    | '/lender'
    | '/financial-professional'
    | '/property-valuer'
    | '/legal-advisor'
    | '/operations-support';
  onBack: () => void;
}) {
  const [form] = Form.useForm<Values>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [welcome, setWelcome] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const request = useRef<{ fingerprint: string; id: string } | null>(null);
  const issuing = useRef(false);
  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );
  async function requestWelcome(values: Values) {
    if (issuing.current) return;
    issuing.current = true;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError('');
    setWelcome(null);
    const secret = values.testerSecret;
    const email = values.email.trim();
    const fingerprint = mode + '\n' + tenantId + '\n' + email.toLowerCase() + '\n' + returnPath;
    if (request.current?.fingerprint !== fingerprint)
      request.current = { fingerprint, id: crypto.randomUUID().replaceAll('-', '') };
    const requestId = request.current.id;
    form.setFieldValue('testerSecret', '');
    try {
      const response = await fetch(
        mode === 'recovery'
          ? '/identity-api/local/v1/persona-credentials/tester/recovery-link'
          : '/identity-api/local/v1/persona-credentials/tester/welcome-link',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Monergy-Tester-Activation': secret,
          },
          body: JSON.stringify({
            tenantId,
            email,
            returnPath,
            requestId,
          }),
          cache: 'no-store',
          redirect: 'error',
          signal: controller.signal,
        },
      );
      if (!response.ok) throw new Error('WELCOME_UNAVAILABLE');
      const receipt = (await response.json()) as Receipt;
      if (
        !validDestination(receipt.welcomePath) ||
        !Number.isFinite(Date.parse(receipt.expiresAt)) ||
        Date.parse(receipt.expiresAt) <= Date.now()
      )
        throw new Error('WELCOME_INVALID');
      if (!controller.signal.aborted) setWelcome(receipt.welcomePath);
    } catch {
      if (!controller.signal.aborted)
        setError(
          `The protected tester ${mode === 'recovery' ? 'recovery' : 'welcome'} link is unavailable. Confirm your LOCAL tester authorization and the pre-provisioned account, or ask the test operator.`,
        );
    } finally {
      issuing.current = false;
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <>
      <h2>Open your LOCAL {mode === 'recovery' ? 'recovery' : 'welcome'} page</h2>
      <Alert
        showIcon
        type="info"
        title="Development tester access only"
        description="This simulated invitation is for an authorized LOCAL/UAT tester. It does not verify control of an email inbox. Your Organization Administrator does not set your password and cannot sign in as you."
      />
      {error && <Alert showIcon type="warning" title={error} />}
      {welcome ? (
        <>
          <Alert
            showIcon
            type="success"
            title={`Protected ${mode === 'recovery' ? 'recovery' : 'welcome'} page is ready`}
            description="Open the page to choose your own password. This link is single-use and expires after five minutes."
          />
          <Button
            block
            type="primary"
            onClick={() => {
              window.location.assign(welcome);
            }}
          >
            Open {mode === 'recovery' ? 'recovery' : 'activation'} page
          </Button>
          <Button
            block
            onClick={() => {
              request.current = null;
              setWelcome(null);
            }}
          >
            Request another link
          </Button>
        </>
      ) : (
        <Form<Values>
          form={form}
          layout="vertical"
          onFinish={(values) => {
            void requestWelcome(values);
          }}
        >
          <Form.Item
            name="email"
            label="Your invited email address"
            rules={[{ required: true }, { type: 'email' }]}
          >
            <Input type="email" autoComplete="email" maxLength={320} disabled={pending} />
          </Form.Item>
          <Form.Item
            name="testerSecret"
            label="Protected LOCAL tester authorization"
            extra="Available only from the authorized local test operator. Never enter your Monergy password here."
            rules={[{ required: true }]}
          >
            <Input.Password autoComplete="off" disabled={pending} />
          </Form.Item>
          <Button type="primary" block htmlType="submit" loading={pending}>
            Request protected {mode === 'recovery' ? 'recovery' : 'welcome'} link
          </Button>
        </Form>
      )}
      <Button
        block
        type="text"
        disabled={pending}
        onClick={() => {
          active.current?.abort();
          request.current = null;
          setWelcome(null);
          onBack();
        }}
      >
        Back to sign in
      </Button>
    </>
  );
}
