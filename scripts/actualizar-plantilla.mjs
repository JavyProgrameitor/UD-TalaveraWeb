
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';

import {
  crearSesion,
  cerrarSesion,
  descargarHTML
} from './descargar-fexfutbol.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DATA_DIR = path.resolve(__dirname, '../src/data');

const ARCHIVO = path.join(DATA_DIR, 'plantilla.json');

const URL_EQUIPO =
  'https://www.fexfutbol.com/pnfg/NPcd/NFG_VisEquipos?cod_primaria=1000119&Codigo_Equipo=2175';

// Limpiar espacios y caracteres innecesarios
function limpiarTexto(texto) {
  return texto.normalize('NFC').replace(/\s+/g, ' ').trim();
}

// Formatear nombres y apellidos
function formatearNombre(texto) {
  const partes = limpiarTexto(texto).split(',');

  if (partes.length !== 2) {
    throw new Error(`Formato de nombre inesperado: ${texto}`);
  }

  const [apellidos, nombre] = partes.map(limpiarTexto);

  if (!nombre || !apellidos) {
    throw new Error(`Nombre incompleto: ${texto}`);
  }

  return `${nombre} ${apellidos}`
    .toLocaleLowerCase('es')
    .replace(/(^|\s)\p{L}/gu, texto => texto.toLocaleUpperCase('es'))
    .replace(/\b(De|Del|La|Las|Los|Y)\b/g, palabra =>
      palabra.toLowerCase()
    );
}

// Generar identificador para asociar fotografías
function generarId(nombre) {
  return nombre
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Extraer una tabla federativa
function extraerGrupo($, grupo, tipo) {
  const patron = new RegExp(
    `^${grupo}\\s*\\((\\d+)\\)$`,
    'i'
  );

  const tablas = $('table').filter((_, tabla) => {
    const encabezado = limpiarTexto(
      $(tabla).find('th').first().text()
    );

    return patron.test(encabezado);
  });

  if (tablas.length !== 1) {
    throw new Error(`No se encontró una tabla única de ${grupo}`);
  }

  const tabla = tablas.first();

  const encabezado = limpiarTexto(
    tabla.find('th').first().text()
  );

  const totalEsperado = Number(encabezado.match(patron)[1]);

  const personas = [];

  tabla.find('tr').each((_, fila) => {
    const celdas = $(fila).children('td');

    if (!celdas.length) return;

    if (celdas.length !== 1) {
      throw new Error(`Fila inesperada en ${grupo}`);
    }

    const nombreFederativo = limpiarTexto(celdas.text());
    const nombre = formatearNombre(nombreFederativo);
    const id = generarId(nombre);

    if (!id) {
      throw new Error(`Identificador vacío en ${grupo}`);
    }

    personas.push({
      id,
      nombre,
      nombreFederativo,
      tipo
    });
  });

  if (personas.length !== totalEsperado) {
    throw new Error(
      `${grupo}: esperados ${totalEsperado}, encontrados ${personas.length}`
    );
  }

  const ids = new Set(personas.map(persona => persona.id));

  if (ids.size !== personas.length) {
    throw new Error(`Identificadores duplicados en ${grupo}`);
  }

  return personas;
}

// Extraer toda la plantilla
function extraerPlantilla($) {
  const jugadores = extraerGrupo($, 'Jugadores', 'jugador');
  const tecnicos = extraerGrupo($, 'Técnicos', 'tecnico');
  const delegados = extraerGrupo($, 'Delegados', 'delegado');

  if (jugadores.length === 0) {
    throw new Error('La plantilla no contiene jugadores');
  }

  return {
    temporada: '2026/2027',
    fuente: 'FEXFUTBOL',
    equipo: 2175,
    totalJugadores: jugadores.length,
    totalTecnicos: tecnicos.length,
    totalDelegados: delegados.length,
    jugadores,
    tecnicos,
    delegados
  };
}

// Guardar únicamente cuando existan cambios
async function guardarPlantilla(datos) {
  await fs.mkdir(DATA_DIR, { recursive: true });

  const contenido = JSON.stringify(datos, null, 2) + '\n';

  const anterior = await fs.readFile(ARCHIVO, 'utf8')
    .catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });

  if (anterior === contenido) {
    console.log('Sin cambios en plantilla.json');
    return;
  }

  await fs.writeFile(`${ARCHIVO}.tmp`, contenido, 'utf8');
  await fs.rename(`${ARCHIVO}.tmp`, ARCHIVO);

  console.log('Actualizado: plantilla.json');
}

// Ejecución principal
async function main() {
  let sesion;

  try {
    let $;

    if (process.argv.includes('--local')) {
      const html = await fs.readFile(
        '/tmp/fex-plantilla-talavera.html',
        'utf8'
      );

      $ = cheerio.load(html);

      console.log('Utilizando HTML local');
    } else {
      sesion = await crearSesion();

      $ = await descargarHTML(URL_EQUIPO, sesion);
    }

    const plantilla = extraerPlantilla($);

    console.log('\n=== PLANTILLA UD TALAVERA ===\n');

    console.log(`Jugadores: ${plantilla.totalJugadores}`);
    console.log(`Técnicos: ${plantilla.totalTecnicos}`);
    console.log(`Delegados: ${plantilla.totalDelegados}`);

    console.table(
      plantilla.jugadores.map(({ id, nombre }) => ({
        id,
        nombre
      }))
    );

    console.table(
      [...plantilla.tecnicos, ...plantilla.delegados]
        .map(({ id, nombre, tipo }) => ({
          id,
          nombre,
          tipo
        }))
    );

    await guardarPlantilla(plantilla);

  } finally {
    if (sesion) {
      await cerrarSesion(sesion);
    }
  }
}

main().catch(error => {
  console.error('Error al actualizar la plantilla:', error.message);
  process.exitCode = 1;
});
