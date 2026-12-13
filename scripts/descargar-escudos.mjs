
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const ejecutar = promisify(execFile);

const __dirname = path.dirname(
  fileURLToPath(import.meta.url)
);

const ARCHIVO_EQUIPOS = path.join(
  __dirname,
  '../src/data/equipos.json'
);

const DIRECTORIO_ESCUDOS = path.join(
  __dirname,
  '../public/images/equipos'
);

async function existeArchivo(ruta) {
  try {
    await fs.access(ruta);
    return true;
  } catch {
    return false;
  }
}

export async function descargarEscudo(equipo) {

  if (!Number.isSafeInteger(equipo.id) || equipo.id <= 0) {
    throw new Error('Identificador de equipo no válido');
  }

  await fs.mkdir(DIRECTORIO_ESCUDOS, {
    recursive: true,
  });
  const nombreArchivo = `${equipo.id}.webp`;

  const destino = path.join(
    DIRECTORIO_ESCUDOS,
    nombreArchivo
  );

  const rutaPublica = `/images/equipos/${nombreArchivo}`;

  // Evitar descargar nuevamente un escudo existente
  if (await existeArchivo(destino)) {
    console.log(`Ya existe: ${equipo.nombre}`);
    return rutaPublica;
  }

  if (!equipo.escudoOrigen) {
    throw new Error('URL del escudo no disponible');
  }

  const url = new URL(equipo.escudoOrigen);

  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'fex.filesnovanet.es'
  ) {
    throw new Error('Origen de imagen no permitido');
  }

  const temporal = await fs.mkdtemp(
    path.join(os.tmpdir(), 'talavera-escudo-')
  );

  const original = path.join(temporal, 'original');
  const optimizado = path.join(temporal, 'escudo.webp');

  try {
    console.log(`Descargando: ${equipo.nombre}`);

    await ejecutar('curl', [
      '--fail',
      '--silent',
      '--show-error',
      '--max-time', '30',
      '--max-filesize', '10485760',
      '--output', original,
      url.href,
    ]);

    // Convertir a WebP conservando las proporciones
    await ejecutar('magick', [
      original + '[0]',
      '-auto-orient',
      '-resize', '256x256>',
      '-strip',
      '-quality', '90',
      optimizado,
    ]);

    // Validar la imagen resultante
    const { stdout } = await ejecutar('magick', [
      'identify',
      '-format', '%m %wx%h',
      optimizado,
    ]);

    if (!stdout.startsWith('WEBP ')) {
      throw new Error('Formato de imagen incorrecto');
    }

    await fs.copyFile(optimizado, destino);

    const stats = await fs.stat(destino);

    console.log(
      `  Correcto: ${stdout} - ` +
      `${(stats.size / 1024).toFixed(2)} KB`
    );

    return rutaPublica;

  } finally {
    await fs.rm(temporal, {
      recursive: true,
      force: true,
    });
  }
}

async function main() {
  console.log('ESCUDOS - UD TALAVERA');
  console.log('=====================\n');

  const datos = JSON.parse(
    await fs.readFile(ARCHIVO_EQUIPOS, 'utf8')
  );

  await fs.mkdir(DIRECTORIO_ESCUDOS, {
    recursive: true,
  });

  let correctos = 0;
  let errores = 0;

  for (const equipo of datos.equipos) {

    // Conservar nuestro escudo original
    if (equipo.esTalavera) {
      equipo.escudo = '/images/EscudoUD-Talavera.webp';

      console.log(
        'Conservando escudo original del Talavera'
      );

      continue;
    }

    try {
      equipo.escudo = await descargarEscudo(equipo);
      correctos++;

    } catch (error) {
      console.error(
        `Error en ${equipo.nombre}: ${error.message}`
      );

      errores++;
    }

    // Evitar peticiones consecutivas demasiado rápidas
    await new Promise(resolve => setTimeout(resolve, 1000));
  }

  await fs.writeFile(
    ARCHIVO_EQUIPOS,
    JSON.stringify(datos, null, 2) + '\n',
    'utf8'
  );

  console.log('\n=== RESUMEN ===\n');
  console.log(`Escudos de rivales disponibles: ${correctos}`);
  console.log(`Errores: ${errores}`);
  console.log('equipos.json actualizado.');

  if (errores > 0) {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    fileURLToPath(import.meta.url)
) {

  main().catch(error => {
    console.error('Error:', error.message);
    process.exitCode = 1;
  });

}
