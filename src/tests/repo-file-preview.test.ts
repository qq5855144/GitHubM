import { describe, expect, it, vi } from 'vitest';
import { decodePreviewText, FilePreviewTooLargeError, getIssueVideoAttachment, getPreviewMedia, readRepoPreviewBlob } from '@/lib/repoFilePreview';

describe('repository file bytes and classification', () => {
  it('keeps empty files editable and decodes UTF-8 BOM and UTF-16 without corrupting the text', () => {
    expect(decodePreviewText(new ArrayBuffer(0))?.text).toBe('');
    const utf8 = new Uint8Array([0xef, 0xbb, 0xbf, 65, 13, 10]);
    expect(decodePreviewText(utf8.buffer)).toEqual({ text: 'A\r\n', encoding: 'utf-8', bom: true });
    const utf16 = new Uint8Array([0xff, 0xfe, 0x2d, 0x4e]);
    expect(decodePreviewText(utf16.buffer)).toEqual({ text: '中', encoding: 'utf-16le', bom: true });
  });

  it('rejects binary bytes and Git LFS pointers instead of showing or editing gibberish', () => {
    expect(decodePreviewText(new Uint8Array([65, 0, 66]).buffer)).toBeNull();
    expect(decodePreviewText(new TextEncoder().encode('version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 123\n').buffer)).toBeNull();
  });

  it('uses raw bytes for missing or malformed inline content', async () => {
    const fetchRaw = vi.fn(async () => new Response(new Uint8Array([65, 66, 67])));
    const missing = await readRepoPreviewBlob({ size: 3, content: '', encoding: 'none' }, fetchRaw, 8);
    expect(missing.size).toBe(3);
    const bad = await readRepoPreviewBlob({ size: 3, content: '!!!', encoding: 'base64' }, fetchRaw, 8, 'video/mp4');
    expect(bad.type).toBe('video/mp4');
    expect(fetchRaw).toHaveBeenCalledTimes(2);
  });

  it('stops an oversized streamed response even if no content length is given', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) { controller.enqueue(new Uint8Array(5)); },
      cancel,
    });
    await expect(readRepoPreviewBlob({ size: 0 }, async () => new Response(stream), 4)).rejects.toBeInstanceOf(FilePreviewTooLargeError);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('identifies video attachments only in the expected repository and upload directory', () => {
    const source = 'https://raw.githubusercontent.com/alice/demo/feature%2Ftest/githubm-assets/issues/clip%201.MP4';
    expect(getIssueVideoAttachment(source, 'ALICE', 'demo')).toMatchObject({
      ref: 'feature/test', path: 'githubm-assets/issues/clip 1.MP4', mime: 'video/mp4',
    });
    expect(getIssueVideoAttachment(source, 'alice', 'other')).toBeNull();
    expect(getIssueVideoAttachment(source.replace('/issues/', '/other/'), 'alice', 'demo')).toBeNull();
    expect(getIssueVideoAttachment(source.replace('raw.githubusercontent.com', 'example.com'), 'alice', 'demo')).toBeNull();
    expect(getPreviewMedia('paper.pdf')?.kind).toBe('pdf');
  });
});
