import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import test from "node:test";
import { buildXlsx } from "./xlsx-export.js";

function unzip(buffer: Buffer, target: string): string {
  let offset = 0;
  while (offset < buffer.length - 30) {
    if (buffer.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.subarray(nameStart, nameStart + nameLength).toString("utf8");
    const dataStart = nameStart + nameLength + extraLength;
    const data = buffer.subarray(dataStart, dataStart + compressedSize);
    if (name === target) return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
    offset = dataStart + compressedSize;
  }
  throw new Error(`Entry not found: ${target}`);
}

test("builds a valid multi-sheet XLSX package with safe inline strings", () => {
  const workbook = buildXlsx([
    { name: "Findings", rows: [["Title", "Address"], ["=HYPERLINK(\"x\")", "0x123"], ["A & B", "<safe>"]] },
    { name: "Summary", rows: [["Count"], [2]] }
  ]);
  assert.equal(workbook.readUInt32LE(0), 0x04034b50);
  assert.equal(workbook.readUInt32LE(workbook.length - 22), 0x06054b50);
  const sheet = unzip(workbook, "xl/worksheets/sheet1.xml");
  assert.match(sheet, /t="inlineStr"/);
  assert.match(sheet, /&amp;/);
  assert.match(sheet, /&lt;safe&gt;/);
  assert.match(sheet, /&apos;=HYPERLINK/);
  const book = unzip(workbook, "xl/workbook.xml");
  assert.match(book, /name="Findings"/);
  assert.match(book, /name="Summary"/);
});

test("rejects invalid worksheet names and excessive rows", () => {
  assert.throws(() => buildXlsx([{ name: "Bad/Name", rows: [] }]), /Invalid or duplicate/);
  assert.throws(() => buildXlsx([{ name: "Large", rows: Array.from({ length: 10002 }, () => []) }]), /10,000/);
});
