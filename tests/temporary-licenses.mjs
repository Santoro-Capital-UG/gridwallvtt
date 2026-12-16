/** Test fixtures only. A new key pair for every test, never saved to disk.
 * Applications use their own public key in normal operation and reject all
 * credentials produced here. Tests explicitly inject the temporary public key.
 */
import {generateKeyPairSync,sign} from 'node:crypto';

export function temporaryLicenses() {
  const {publicKey, privateKey}=generateKeyPairSync('ed25519');
  const der=publicKey.export({type:'spki',format:'der'});
  const raw=Buffer.from(publicKey.export({format:'jwk'}).x,'base64url');
  function fixture(prefix,fields) {
    const encoded=Buffer.from(JSON.stringify(fields)).toString('base64url');
    const data=prefix.startsWith('TP') ? 'TABLINKPDF-v1:'+prefix+':'+encoded :
      prefix==='SHPRO' ? 'SHPRO.'+encoded : encoded;
    const signature=sign(null,Buffer.from(data),privateKey);
    return prefix+'-'+encoded+'.'+signature.toString('base64url');
  }
  return {
    fixture,rawHex:raw.toString('hex'),rawUrl:raw.toString('base64url'),
    derBase64:der.toString('base64'),derUrl:der.toString('base64url')
  };
}
