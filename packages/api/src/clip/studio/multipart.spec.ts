import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ReceivedUpload } from './multipart';
import { receiveUpload } from './multipart';

async function post(form: FormData, maxBytes: number): Promise<ReceivedUpload> {
  let result!: ReceivedUpload;
  const server = http.createServer((req, res) => {
    void receiveUpload(req, maxBytes).then((value) => {
      result = value;
      res.end('done');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: form }).catch(() => undefined);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  return result;
}

describe('receiveUpload', () => {
  it('reads the file part and the text fields', async () => {
    const form = new FormData();
    form.append('label', 'سارا');
    form.append('file', new Blob([Buffer.from('audio-bytes')]), 'whatever.exe');
    const got = await post(form, 1024);
    expect(got).toEqual({
      ok: true,
      fields: { label: 'سارا' },
      file: Buffer.from('audio-bytes'),
    });
  });

  it('stops a file over the limit', async () => {
    const form = new FormData();
    form.append('file', new Blob([Buffer.alloc(5000)]), 'big');
    expect(await post(form, 1000)).toEqual({ ok: false, code: 'upload_too_large' });
  });

  it('refuses a request with no file part', async () => {
    const form = new FormData();
    form.append('label', 'x');
    expect(await post(form, 1000)).toEqual({ ok: false, code: 'invalid_request' });
  });
});
