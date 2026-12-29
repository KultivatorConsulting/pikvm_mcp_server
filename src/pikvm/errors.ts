/**
 * Non-2xx response from the PiKVM API
 */
export class PiKVMApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'PiKVMApiError';
  }
}
