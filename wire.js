// The private line between laptop and phone: a plain TCP socket with every message encrypted (AES-256-GCM) by the key in the QR code.
// Someone else on the same Wi-Fi can't read it, change it, or connect without that key. android/src/.../Link.java speaks the same language.
//
//   phone:  "WB1\n" + 16 random bytes      laptop:  16 random bytes
//   key for each direction = HMAC-SHA256(shared key, "c2s" or "s2c" + both random parts)
//   then:   4 bytes length, then the encrypted [0 or 1][data], 1 meaning zlib. The count of the message is its nonce, so nothing can be replayed.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';

export const HELLO = Buffer.from('WB1\n');
const FIRST = 1 << 20, MOST = 64 << 20, TAG = 16;
const nonce = n => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 4); return b; };

export class Wire extends EventEmitter {
  constructor(sock, key, client = false) {
    super();
    Object.assign(this, { sock, key, client, buf: Buffer.alloc(0), out: 0, in: 0, open: false, heard: Date.now() });
    sock.setNoDelay(true);
    sock.on('data', d => { try { this.data(d); } catch { this.close(); } });
    sock.on('error', () => this.close()); sock.on('close', () => this.close());
    this.timer = setInterval(() => { if (Date.now() - this.heard > (this.open ? 20000 : 6000)) this.close(); else if (this.open && this.keys) this.send({ k: 'ping' }); }, 5000);
    this.mine = crypto.randomBytes(16);
    if (client) sock.write(Buffer.concat([HELLO, this.mine]));
  }
  start(theirs) {
    const both = this.client ? Buffer.concat([this.mine, theirs]) : Buffer.concat([theirs, this.mine]);
    const k = w => crypto.createHmac('sha256', this.key).update(w).update(both).digest();
    this.keys = this.client ? { out: k('c2s'), in: k('s2c') } : { out: k('s2c'), in: k('c2s') };
    if (!this.client) this.sock.write(this.mine);
    this.emit('ready');
  }
  data(d) {
    this.heard = Date.now();
    this.parts = this.parts || []; this.parts.push(d); this.size = (this.size || 0) + d.length;
    if (this.need && this.size < this.need) return;     // don't glue a big message together again for every small piece
    let b = this.parts.length > 1 ? Buffer.concat(this.parts) : this.parts[0];
    if (!this.keys) {
      const n = this.client ? 16 : 20;
      if (b.length < n) return this.keep(b, n);
      if (!this.client && !b.subarray(0, 4).equals(HELLO)) return this.close();
      this.start(Buffer.from(b.subarray(n - 16, n))); b = b.subarray(n);
    }
    while (b.length >= 4) {
      const n = b.readUInt32BE(0);
      if (n < TAG + 1 || n > (this.open ? MOST : FIRST)) return this.close();
      if (b.length < 4 + n) return this.keep(b, 4 + n);
      const dec = crypto.createDecipheriv('aes-256-gcm', this.keys.in, nonce(this.in++));
      dec.setAuthTag(b.subarray(4 + n - TAG, 4 + n));
      const plain = Buffer.concat([dec.update(b.subarray(4, 4 + n - TAG)), dec.final()]);     // throws when the key is wrong
      this.open = true; b = b.subarray(4 + n);
      const m = JSON.parse((plain[0] ? zlib.inflateSync(plain.subarray(1), { maxOutputLength: MOST * 4 }) : plain.subarray(1)).toString('utf8'));
      if (m.k !== 'ping') this.emit('message', m);
      if (this.gone) return;
    }
    this.keep(b, 0);
  }
  keep(b, need) { this.parts = b.length ? [b] : []; this.size = b.length; this.need = need; }
  send(m) {
    if (this.gone || !this.keys) return false;
    let d = Buffer.from(JSON.stringify(m)), z = 0;
    if (d.length > 900) { d = zlib.deflateSync(d, { level: 3 }); z = 1; }
    const c = crypto.createCipheriv('aes-256-gcm', this.keys.out, nonce(this.out++));
    const body = Buffer.concat([c.update(Buffer.concat([Buffer.from([z]), d])), c.final(), c.getAuthTag()]), head = Buffer.alloc(4);
    head.writeUInt32BE(body.length); this.sock.write(Buffer.concat([head, body])); return true;
  }
  close() { if (this.gone) return; this.gone = true; clearInterval(this.timer); this.sock.destroy(); this.emit('close'); }
}
