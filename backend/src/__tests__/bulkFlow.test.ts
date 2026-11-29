import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBulkSubject,
  detectUnknownTokens,
  escapeHtmlText,
  normalizeConcern,
  renderBulkBody,
} from '../utils/bulkComposer';
import {
  sanitizeAttachmentFilename,
  validateAttachmentContent,
  validateAttachmentFilename,
} from '../utils/attachmentValidator';
import { AppError } from '../utils/appError';

test('buildBulkSubject formats "[Concern] [Company] Team" and strips header control chars', () => {
  const subject = buildBulkSubject('  Cloud\r\nSecurity   Audit  ', 'Acme\nCorp');
  assert.equal(subject, 'Cloud Security Audit Acme Corp Team');
});

test('normalizeConcern rejects empty and >150 character concerns', () => {
  assert.throws(() => normalizeConcern('   \r\n  '), (err: any) => err instanceof AppError && err.statusCode === 400);
  const longConcern = 'a'.repeat(151);
  assert.throws(() => normalizeConcern(longConcern), (err: any) => err instanceof AppError && err.statusCode === 400);
});

test('renderBulkBody substitutes {{company}}, escapes HTML, and rejects unknown tokens', () => {
  assert.deepEqual(detectUnknownTokens('Hi {{company}}, from {{sender}} & {{foo}}'), ['{{sender}}', '{{foo}}']);

  assert.throws(
    () => renderBulkBody('Hello {{firstName}} at {{company}}', 'Acme'),
    (err: any) => err instanceof AppError && err.code === 'VALIDATION_ERROR'
  );

  const rendered = renderBulkBody('Hi {{company}},\n\n<script>alert(1)</script>', 'Acme & Co');
  assert.equal(rendered.bodyText, 'Hi Acme & Co,\n\n<script>alert(1)</script>');
  assert.ok(rendered.bodyHtml.includes('Hi Acme &amp; Co,'));
  assert.ok(rendered.bodyHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!rendered.bodyHtml.includes('<script>'));
});

test('escapeHtmlText escapes &, <, >, ", and single quote', () => {
  assert.equal(escapeHtmlText(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('attachmentValidator sanitizes filenames and rejects double extensions and executables', () => {
  assert.equal(sanitizeAttachmentFilename('../../evil\r\n"file".pdf'), 'evil___file_.pdf');

  assert.throws(
    () => validateAttachmentFilename('malware.exe'),
    (err: any) => err instanceof AppError && err.code === 'VALIDATION_ERROR'
  );
  assert.throws(
    () => validateAttachmentFilename('invoice.pdf.exe'),
    (err: any) => err instanceof AppError && err.code === 'VALIDATION_ERROR'
  );
  assert.throws(
    () => validateAttachmentFilename('invoice.exe.pdf'),
    (err: any) => err instanceof AppError && err.code === 'VALIDATION_ERROR'
  );
  assert.throws(
    () => validateAttachmentFilename('archive.zip'),
    (err: any) => err instanceof AppError && err.code === 'VALIDATION_ERROR'
  );
});

test('attachmentValidator verifies magic bytes and computes sha256', () => {
  const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n', 'ascii');
  const res = validateAttachmentContent({
    filename: 'proposal.pdf',
    mimeType: 'application/pdf',
    buffer: validPdf,
  });
  assert.equal(res.sanitizedFilename, 'proposal.pdf');
  assert.equal(res.extension, 'pdf');
  assert.equal(res.size, validPdf.length);
  assert.equal(res.sha256.length, 64);

  const fakePdf = Buffer.from('MZ\x90\x00not a pdf', 'ascii');
  assert.throws(
    () =>
      validateAttachmentContent({
        filename: 'fake.pdf',
        mimeType: 'application/pdf',
        buffer: fakePdf,
      }),
    (err: any) => err instanceof AppError && err.code === 'VALIDATION_ERROR'
  );
});
