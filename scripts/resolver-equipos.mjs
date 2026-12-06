
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(
  fileURLToPath(import.meta.url)
);

const DATA_DIR = path.join(__dirname, '../src/data');

function normalizarNombre(nombre) {

  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[."']/g, '')
    .replace(/\s+/g, ' ')
    .trim();

}

export async function cargarCatalogoEquipos() {

  const catalogo = new Map();

  const archivos = [
    'equipos.json',
    'equipos-adicionales.json',
  ];

  for (const archivo of archivos) {

    let datos;

    try {

      datos = JSON.parse(
        await fs.readFile(
          path.join(DATA_DIR, archivo),
          'utf8'
        )
      );

    } catch (error) {

      if (
        error.code === 'ENOENT' &&
        archivo === 'equipos-adicionales.json'
      ) {
        continue;
      }

      throw error;

    }

    for (const equipo of datos.equipos) {

      const clave = normalizarNombre(equipo.nombre);

      if (
        catalogo.has(clave) &&
        catalogo.get(clave).id !== equipo.id
      ) {
        throw new Error(
          `Nombre de equipo ambiguo: ${equipo.nombre}`
        );
      }

      catalogo.set(clave, equipo);

    }

  }

  return catalogo;

}

export function resolverEquipo(nombre, catalogo) {

  const equipo = catalogo.get(
    normalizarNombre(nombre)
  );

  return {

    id: equipo?.id ?? null,
    nombre,
    escudo: equipo?.escudo ?? null,
    identificado: Boolean(equipo),

  };

}

async function main() {

  const catalogo = await cargarCatalogoEquipos();

  console.log(
    'Equipos disponibles:', catalogo.size
  );

  const nombres = [
    'U.D. TALAVERA "A"',
    'A.D. LOBON',
    'C.P. GRAN MAESTRE "A"',
    'U.C. LA ESTRELLA "A"',
  ];

  console.table(
    nombres.map(nombre =>
      resolverEquipo(nombre, catalogo)
    )
  );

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
