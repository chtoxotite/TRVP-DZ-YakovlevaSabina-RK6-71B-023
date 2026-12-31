import { createPublicKey } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import mysql from 'mysql2/promise';

const envFile = new URL('./.env', import.meta.url);
if (existsSync(envFile)) loadEnvFile(envFile);

function readConfig(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

function parsePublicKey(value) {
  const text = value.toString().trim();
  try {
    const pem = text.startsWith('-----BEGIN ') ? text : Buffer.from(text, 'base64');
    return createPublicKey(pem).export({ type: 'spki', format: 'pem' });
  } catch {
    throw new Error('Укажите целиком значение server_public_key из Workbench или открытый ключ в формате PEM.');
  }
}

async function ask(question, hidden = false) {
  const output = hidden ? new Writable({ write(_chunk, _encoding, done) { done(); } }) : process.stdout;
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  if (hidden) process.stdout.write(question);
  try {
    return await terminal.question(hidden ? '' : question);
  } finally {
    terminal.close();
    if (hidden) process.stdout.write('\n');
  }
}

const config = readConfig(new URL('./db_config.json', import.meta.url));
const localFile = join(homedir(), 'trvp_023.local.json');
const localConfig = existsSync(localFile) ? readConfig(localFile) : {};
const host = process.env.DB_HOST || config.host;
const port = Number(process.env.DB_PORT || config.port);
const sameHost = host === config.host || (host === 'localhost' && config.host === '127.0.0.1');
const defaultKey = sameHost && port === config.port ? config.serverPublicKey : undefined;
const keyFile = process.env.DB_SERVER_PUBLIC_KEY_FILE || localConfig.serverPublicKeyFile;
const caFile = process.env.DB_SSL_CA;
const configuredKey = keyFile ? readFileSync(keyFile) : (localConfig.serverPublicKey || defaultKey);
let serverPublicKey = !caFile && configuredKey ? parsePublicKey(configuredKey) : undefined;
let password = process.env.DB_PASSWORD ?? localConfig.password ?? (config.password || undefined);

if (process.stdin.isTTY && process.stdout.isTTY) {
  if (!caFile && !serverPublicKey) {
    const encoded = await ask('Вставьте server_public_key из результата импорта в MySQL Workbench: ');
    serverPublicKey = parsePublicKey(encoded);
  }
  if (password === undefined) password = await ask(`Пароль MySQL (${process.env.DB_USER || config.user}): `, true);
}

export const pool = mysql.createPool({
  host,
  port,
  user: process.env.DB_USER || config.user,
  password,
  database: process.env.DB_NAME || config.database,
  charset: 'utf8mb4',
  dateStrings: true,
  serverPublicKey,
  ssl: caFile ? { ca: readFileSync(caFile), verifyIdentity: true } : undefined
});

export async function transaction(operation) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await operation(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}
