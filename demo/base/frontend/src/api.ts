export async function get<T>(path: string): Promise<T> {
  return read<T>(await fetch(path));
}

export async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return read<T>(
    await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    }),
  );
}

async function read<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data as T;
}
