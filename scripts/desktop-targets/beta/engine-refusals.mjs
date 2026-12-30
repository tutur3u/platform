import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

// Use the staged app's own startup, authentication and teardown code.
export function refusals(app, makeProgram) {
  const load = (name) => import(pathToFileURL(join(app, name)).href);
  const good = {
    desktopService: 1,
    background: false,
    format: 23,
    features: ['keys'],
    contract: {
      writeFormat: 23,
      readFormats: [23],
      features: ['chat', 'models', 'settings', 'web-state'],
      protections: ['refuse-missing-database', 'refuse-newer-format'],
    },
  };
  const mismatch = /Wrong desktop service/;
  for (const [name, change, reason] of [
    ['matching answer', {}, null],
    ['background active', { background: true }, mismatch],
    ['wrong format', { format: 24 }, mismatch],
    ['missing feature', { features: [] }, mismatch],
    ['extra feature', { features: ['keys', 'offline'] }, mismatch],
    [
      'changed contract',
      { contract: { ...good.contract, readFormats: [22, 23] } },
      mismatch,
    ],
    [
      'missing chat',
      {
        contract: {
          ...good.contract,
          features: ['models', 'settings', 'web-state'],
        },
      },
      mismatch,
    ],
    [
      'extra contract feature',
      {
        contract: {
          ...good.contract,
          features: [...good.contract.features, 'extra'],
        },
      },
      mismatch,
    ],
    ['previous engine', { version: '0.7.0' }, mismatch],
    ['another port', { wrongPort: true }, /named no port/],
    ['non-200 response', { status: 503 }, /Engine authentication failed/],
  ]) {
    test('desktop engine handshake: ' + name, { timeout: 60000 }, async (t) => {
      const { startEngine } = await load('src/main/lumen/engine.ts');
      const { aFolder, aProgram, isRunning, until } =
        await load('test/lumen-help.ts');
      const folder = aFolder(t);
      const {
        status = 200,
        wrongPort = false,
        ...meta
      } = { ...good, ...change };
      const body = `
        const fs=require('node:fs');
        const path=require('node:path');
        const home=process.env.LUMEN_HOME;
        const port=Number(process.argv[process.argv.indexOf('--port')+1]);
        const token=require('node:crypto').randomBytes(32).toString('base64url');
        const db=Buffer.alloc(4096);
        db.write('SQLite format 3'); db.writeUInt32BE(23,60);
        fs.writeFileSync(path.join(home,'lumen.db'),db);
        require('node:http').createServer((req,res)=>{
          if(req.headers['x-lumen-token']!==token){res.writeHead(401);res.end();return;}
          res.writeHead(${status},{'content-type':'application/json'});
          res.end(JSON.stringify({...${JSON.stringify(meta)},dataDir:home}));
        }).listen(port,'127.0.0.1',()=>{
          fs.writeFileSync(path.join(home,'session-token'),token);
          fs.writeFileSync(path.join(home,'fixture-pid'),String(process.pid));
          fs.writeFileSync(path.join(home,'lumen.pid'),JSON.stringify({
            pid:process.pid,port:${wrongPort}?(port===65535?port-1:port+1):port,open:false
          }));
        });`;
      const program = await (makeProgram ?? aProgram)(t, body);
      const engine = await startEngine({
        folder,
        program,
        keychain: false,
        offline: false,
        contract: { version: '0.7.3', format: 23 },
      });
      t.after(() => engine.stop());
      if (reason) await assert.rejects(engine.ready, reason);
      else {
        assert.equal((await engine.ready).version, '0.7.3');
        await engine.stop();
      }
      await engine.gone;
      const pid = Number(
        readFileSync(join(folder, 'data', 'fixture-pid'), 'utf8')
      );
      assert(Number.isSafeInteger(pid) && pid > 1);
      assert(
        await until(() => !isRunning(pid)),
        'Fixture survived the app refusal'
      );
    });
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  refusals(resolve(process.argv[2]));
