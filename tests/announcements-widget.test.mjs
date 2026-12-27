import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const page=await readFile(new URL('../index.html',import.meta.url),'utf8');
const script=await readFile(new URL('../announcements.js',import.meta.url),'utf8');
test('le flux des annonces publiées est chargé sur la page publique',()=>{
 assert.ok(page.includes('/announcements.js'));
 assert.ok(script.includes('/api/public/announcements'));
});
