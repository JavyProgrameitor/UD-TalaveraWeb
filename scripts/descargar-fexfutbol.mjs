
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as esperar } from 'node:timers/promises';

import * as cheerio from 'cheerio';
import iconv from 'iconv-lite';

const ejecutar = promisify(execFile);

export const CONFIG = {
  temporada: 22,
  competicion: 22923449,
  grupo: 22923451,
  equipo: 2175,
  baseUrl: 'https://www.fexfutbol.com',
};

// Crear una sesión temporal de descarga
export async function crearSesion() {

  const directorio = await fs.mkdtemp(
    path.join(os.tmpdir(), 'fexfutbol-')
  );

  const cookies = path.join(directorio, 'cookies.txt');

  await fs.writeFile(cookies, '');

  return {
    directorio,
    cookies,
  };

}

// Eliminar los archivos temporales
export async function cerrarSesion(sesion) {

  await fs.rm(sesion.directorio, {
    recursive: true,
    force: true,
  });

}

// Construir las URL federativas
export function urlClasificacion(jornada = null) {

  const url = new URL(
    '/pnfg/NPcd/NFG_VisClasificacion',
    CONFIG.baseUrl
  );

  url.searchParams.set('cod_primaria', '1000120');
  url.searchParams.set('codcompeticion', CONFIG.competicion);
  url.searchParams.set('codgrupo', CONFIG.grupo);

  if (jornada !== null) {
    url.searchParams.set('codjornada', jornada);
  }

  return url.href;

}

export function urlCalendario(jornada) {

  const url = new URL(
    '/pnfg/NPcd/NFG_VisCalendario_Vis',
    CONFIG.baseUrl
  );

  url.searchParams.set('cod_primaria', '1000120');
  url.searchParams.set('codtemporada', CONFIG.temporada);
  url.searchParams.set('codcompeticion', CONFIG.competicion);
  url.searchParams.set('codgrupo', CONFIG.grupo);
  url.searchParams.set('CodJornada', jornada);

  return url.href;

}

export function urlJornada(jornada) {

  const url = new URL(
    '/pnfg/NPcd/NFG_CmpJornada',
    CONFIG.baseUrl
  );

  url.searchParams.set('cod_primaria', '1000120');
  url.searchParams.set('CodTemporada', CONFIG.temporada);
  url.searchParams.set('CodCompeticion', CONFIG.competicion);
  url.searchParams.set('CodGrupo', CONFIG.grupo);
  url.searchParams.set('CodJornada', jornada);

  return url.href;

}

// Descargar y validar una página HTML
export async function descargarHTML(
  url,
  sesion,
  selectorEsperado
) {

  console.log(`Descargando: ${url}`);

  const { stdout } = await ejecutar(
    'curl',
    [
      '--location',
      '--silent',
      '--show-error',
      '--fail',
      '--connect-timeout', '15',
      '--max-time', '60',
      '--cookie', sesion.cookies,
      '--cookie-jar', sesion.cookies,
      '--user-agent', 'Mozilla/5.0',
      url,
    ],
    {
      encoding: 'buffer',
      maxBuffer: 5 * 1024 * 1024,
    }
  );

if (stdout.length < 1000) {

  throw new Error(
    `Respuesta HTML demasiado pequeña (${stdout.length} bytes). ` +
    'Posible incidencia del servidor o limitación de acceso. ' +
    'Actualización cancelada.'
  );

}

  const html = iconv.decode(
    stdout,
    'ISO-8859-15'
  );

  const $ = cheerio.load(html);

  if (selectorEsperado && !$(selectorEsperado).length) {

    throw new Error(
      `No se encontró el selector: ${selectorEsperado}`
    );

  }

  console.log(
    `  Correcto: ${(stdout.length / 1024).toFixed(2)} KB`
  );

  // Evitar peticiones consecutivas demasiado rápidas
  await esperar(5000);

  return $;

}
