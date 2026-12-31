import { checkCertificates, type CertificateStore } from '../local/certificate-store.js';
import type { AdmittedCert } from './directory.js';
import { trustRows, type SqlExecutor, type SqlRun } from './sqlite-mirror.js';

function load(run: SqlRun) {
  const rows = trustRows(run, 'SELECT * FROM trust_certificates ORDER BY rowid');
  return checkCertificates(rows.map(({ certSig, umkPub, ...cert }) => ({ cert, certSig, umkPub })));
}

export class SqliteCertificateStore implements CertificateStore {
  constructor(private readonly db: SqlExecutor) {}

  async read() {
    return this.db.transaction((run) => [...load(run).values()]);
  }

  async save(batch: readonly AdmittedCert[]) {
    await this.db.transaction((run) => {
      const held = load(run);
      const staged = checkCertificates(batch, new Map(held));
      for (const [id, { cert, certSig, umkPub }] of staged) {
        if (held.has(id)) continue;
        run.all(
          `INSERT INTO trust_certificates
           (device_id, user_id, server_name, dsk_pub, security_level, created_at, cert_sig, umk_pub)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            cert.userId,
            cert.serverName,
            cert.dskPub,
            cert.securityLevel,
            cert.createdAt,
            certSig,
            umkPub,
          ],
        );
      }
    });
  }
}
