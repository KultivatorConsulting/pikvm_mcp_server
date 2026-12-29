/**
 * Listing and switching the ports of a multi-port KVM switch behind the PiKVM.
 *
 * Each kind of switch is a PortBackend. Only the PiKVM Switch (/api/switch) is
 * supported so far; switches driven through GPIO (/api/gpio) can be added as another one.
 */

import { PiKVMApiError } from './errors.js';

export interface KvmPort {
  /** The number shown in the PiKVM web UI: "3", or "2.3" (unit.port) when units are chained */
  id: string;
  name: string;
  active: boolean;
  /** Whether a video / USB cable from a powered machine is detected; undefined if unknown */
  video?: boolean;
  usb?: boolean;
}

export interface PortBackend {
  readonly label: string;
  /** The ports, or null if this kind of switch isn't present. */
  list(): Promise<KvmPort[] | null>;
  /**
   * Make a port returned by list() active. Resolves once the switch reports it, with a
   * warning if the change may still be in progress; rejects if it never does.
   */
  select(port: KvmPort): Promise<{ warning?: string }>;
}

export type ApiRequest = <T>(method: string, path: string) => Promise<T>;

export function describePort(port: KvmPort): string {
  return port.name ? `${port.id} (${port.name})` : port.id;
}

/**
 * Find a port by id or, failing that, by its exact name (ignoring case).
 * Never guesses: input sent to the wrong machine can do real damage.
 */
export function findPort(ports: KvmPort[], query: string): KvmPort {
  const wanted = query.trim();
  const byId = ports.find((p) => p.id === wanted);
  if (byId) return byId;

  const byName = ports.filter((p) => p.name && p.name.toLowerCase() === wanted.toLowerCase());
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new Error(`More than one port is named "${wanted}": use the port id (${byName.map((p) => p.id).join(', ')})`);
  }
  throw new Error(`No port "${wanted}". Available ports: ${ports.map(describePort).join(', ')}`);
}

/** The parts of GET /api/switch used here */
export interface SwitchState {
  model?: { ports?: Array<{ id?: string; name?: string; unit: number; channel: number }> };
  summary?: { active_port?: number; synced?: boolean };
  video?: { links?: boolean[] };
  usb?: { links?: boolean[] };
}

/** Ports in kvmd's order, so the array index is the port number its API expects. */
export function parseSwitchState(state: SwitchState | undefined): KvmPort[] {
  const ports = state?.model?.ports ?? [];
  const chained = ports.some((p) => p.unit > 0);
  return ports.map((p, index) => ({
    // Older kvmd versions don't send an id
    id: p.id ?? (chained ? `${p.unit + 1}.${p.channel + 1}` : `${p.channel + 1}`),
    name: p.name ?? '',
    active: state?.summary?.active_port === index,
    video: state?.video?.links?.[index],
    usb: state?.usb?.links?.[index],
  }));
}

const POLL_MS = 200;
const CONFIRM_TIMEOUT_MS = 5000;
const SYNC_TIMEOUT_MS = 3000;

/**
 * How long to wait after a switch is confirmed. On a real PiKVM Switch the picture was
 * garbled, shifted or black for up to 4 s, with good frames in between, so waiting for a
 * good frame isn't enough. Mutable so that tests don't have to wait.
 */
export const switchTiming = { settleMs: 5000 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** PiKVM's own multi-port switch, including chained units. */
export class PiKVMSwitchBackend implements PortBackend {
  readonly label = 'PiKVM Switch';

  constructor(private readonly request: ApiRequest) {}

  private async state(): Promise<SwitchState | undefined> {
    return (await this.request<{ result?: SwitchState }>('GET', '/switch')).result;
  }

  async list(): Promise<KvmPort[] | null> {
    try {
      const ports = parseSwitchState(await this.state());
      return ports.length > 0 ? ports : null; // no switch attached
    } catch (err) {
      if (err instanceof PiKVMApiError && err.status === 404) return null; // kvmd without switch support
      throw err;
    }
  }

  async select(port: KvmPort): Promise<{ warning?: string }> {
    const index = parseSwitchState(await this.state()).findIndex((p) => p.id === port.id);
    if (index < 0) throw new Error(`Port ${describePort(port)} is no longer available`);

    // A whole number is a 0-based index to kvmd; only "unit.port" decimals are 1-based.
    // It answers ok before switching, and even for a port that doesn't exist, so check.
    await this.request('POST', `/switch/set_active?port=${index}`);
    await this.waitFor((s) => s?.summary?.active_port === index, CONFIRM_TIMEOUT_MS, () => {
      throw new Error(
        `The switch did not confirm port ${describePort(port)}. Take a screenshot to see which machine is active before sending any input`,
      );
    });

    // active_port is the port asked for; the hardware and the video follow a few seconds later.
    await sleep(switchTiming.settleMs);
    // "synced" also covers EDIDs and LED colours, so false doesn't prove the port is wrong,
    // only that the switch hasn't finished applying its settings.
    let warning: string | undefined;
    await this.waitFor((s) => s?.summary?.synced === true, SYNC_TIMEOUT_MS, () => {
      warning = 'The switch reports that it has not finished applying its settings (not synced), so the change may not have taken effect.';
    });
    return { warning };
  }

  private async waitFor(
    done: (state: SwitchState | undefined) => boolean,
    timeoutMs: number,
    onTimeout: () => void,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!done(await this.state())) {
      if (Date.now() >= deadline) return onTimeout();
      await sleep(POLL_MS);
    }
  }
}
