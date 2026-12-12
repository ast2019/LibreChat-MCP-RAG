/**
 * `busboy` is not declared in this package. It is already installed (v1.6, a dependency of
 * `multer`, which the api declares), and the build leaves it external. Declared narrowly
 * rather than adding a dependency and its types package: only the multipart parser used by
 * the video upload is described here.
 */
declare module 'busboy' {
  import type { Readable, Writable } from 'node:stream';
  import type { IncomingHttpHeaders } from 'node:http';

  interface BusboyConfig {
    headers: IncomingHttpHeaders;
    limits?: {
      fieldSize?: number;
      fields?: number;
      fileSize?: number;
      files?: number;
      parts?: number;
    };
  }

  interface Busboy extends Writable {
    on(event: 'field', listener: (name: string, value: string) => void): this;
    on(event: 'file', listener: (name: string, file: Readable) => void): this;
    on(event: 'filesLimit' | 'close', listener: () => void): this;
    on(event: 'error', listener: (error: unknown) => void): this;
  }

  export default function Busboy(config: BusboyConfig): Busboy;
}
