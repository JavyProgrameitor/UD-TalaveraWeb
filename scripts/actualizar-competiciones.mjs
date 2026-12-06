
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CONFIG,
  crearSesion,
  cerrarSesion,
  descargarHTML,
} from './descargar-fexfutbol.mjs';

import {
  extraerCompeticiones,
} from './detectar-competiciones.mjs';

import {
  extraerEliminatorias,
} from './extraer-eliminatorias.mjs';

import {
  extraerEquiposGrupo,
} from './extraer-equipos-grupo.mjs';

import {
  cargarCatalogoEquipos,
  resolverEquipo,
} from './resolver-equipos.mjs';

import {
  descargarEscudo,
} from './descargar-escudos.mjs';

const __dirname = path.dirname(
  fileURLToPath(import.meta.url)
);

const DATA_DIR = path.join(__dirname, '../src/data');

const TEMPORADA = '2026/2027';

function urlCompeticiones() {

  const url = new URL(
    '/pnfg/NPcd/NFG_VisCompeticiones_Equipo',
    CONFIG.baseUrl
  );

  url.searchParams.set('cod_primaria', '1000123');
  url.searchParams.set('codequipo', CONFIG.equipo);
  url.searchParams.set('codtemporada', CONFIG.temporada);

  return url.href;

}

function normalizarNombre(nombre) {

  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[."']/g, '')
    .replace(/\s+/g, ' ')
    .trim();

}

async function guardarJSON(nombre, datos) {

  await fs.mkdir(DATA_DIR, { recursive: true });

  const archivo = path.join(DATA_DIR, nombre);
  const temporal = `${archivo}.${process.pid}.tmp`;

  const contenido = JSON.stringify(datos, null, 2) + '\n';

  try {

    const anterior = await fs.readFile(
      archivo, 'utf8'
    ).catch(error => {

      if (error.code === 'ENOENT') return null;

      throw error;

    });

    if (anterior === contenido) {

      console.log(`Sin cambios: ${nombre}`);
      return;

    }

    await fs.writeFile(temporal, contenido, 'utf8');
    await fs.rename(temporal, archivo);

    console.log(`Archivo actualizado: ${nombre}`);

  } finally {

    await fs.rm(temporal, { force: true });

  }

}

async function obtenerNuevoEquipo(equipo, sesion) {

  const url = new URL(
    '/pnfg/NPcd/NFG_VisEquipos',
    CONFIG.baseUrl
  );

  url.searchParams.set('cod_primaria', '1000119');
  url.searchParams.set('Codigo_Equipo', equipo.id);

  const $ = await descargarHTML(
    url.href,
    sesion,
    'span.la_roja_regular_titulo1'
  );

  const nombreFicha = limpiarNombreFicha(
    $('span.la_roja_regular_titulo1').first().text()
  );

  if (
    normalizarNombre(nombreFicha) !==
    normalizarNombre(equipo.nombre)
  ) {
    throw new Error(
      `La ficha no corresponde a ${equipo.nombre}`
    );
  }

  const imagenes = $(
    'img[src*="/pnfg/pimg/Equipos/"], ' +
    'img[src*="/pnfg/pimg/Clubes/"]'
  );

  if (imagenes.length !== 1) {
    throw new Error(
      `No se pudo identificar el escudo de ${equipo.nombre}`
    );
  }

  const origen = new URL(
    imagenes.first().attr('src'),
    'https://fex.filesnovanet.es'
  );

  const nuevoEquipo = {

    id: equipo.id,
    nombre: equipo.nombre,
    esTalavera: false,
    escudoOrigen: origen.href,
    escudo: null,

  };

  nuevoEquipo.escudo = await descargarEscudo(
    nuevoEquipo
  );

  return nuevoEquipo;

}

function limpiarNombreFicha(texto) {
  return texto.replace(/\s+/g, ' ').trim();
}


async function procesarCompeticion(
  competicion,
  catalogo,
  sesion
) {

  console.log(`\n=== ${competicion.nombre} ===\n`);

  const html = await descargarHTML(
    competicion.urlFicha,
    sesion,
    'h4.la_roja_regular_titulo1'
  );

  const datos = extraerEliminatorias(html);

  if (datos.temporada !== TEMPORADA) {
    throw new Error('Temporada incorrecta');
  }

  const pendientes = new Set();

  for (const partido of datos.partidos) {

    for (const lado of ['local', 'visitante']) {

      const equipo = resolverEquipo(
        partido[lado].nombre,
        catalogo
      );

      if (!equipo.identificado) {
        pendientes.add(partido[lado].nombre);
      }

    }

  }

  let equiposGrupo = [];

  if (pendientes.size) {

    const htmlGrupo = await descargarHTML(
      competicion.urlGrupo,
      sesion,
      'table.table-striped.table-hover'
    );

    equiposGrupo = extraerEquiposGrupo(
      htmlGrupo
    ).equipos;

  }

  for (const partido of datos.partidos) {

    for (const lado of ['local', 'visitante']) {

      const equipo = resolverEquipo(
        partido[lado].nombre,
        catalogo
      );

      if (equipo.identificado) {

        partido[lado].id = equipo.id;
        partido[lado].escudo = equipo.escudo;

      } else {

        const coincidencias = equiposGrupo.filter(e =>
          normalizarNombre(e.nombre) ===
          normalizarNombre(partido[lado].nombre)
        );

        if (coincidencias.length !== 1) {

          throw new Error(
            `No se pudo identificar: ${partido[lado].nombre}`
          );

        }

        const nuevoEquipo = await obtenerNuevoEquipo(
          coincidencias[0],
          sesion
        );

        catalogo.set(
          normalizarNombre(nuevoEquipo.nombre),
          nuevoEquipo
        );

        partido[lado].id = nuevoEquipo.id;
        partido[lado].escudo = nuevoEquipo.escudo;

      }

    }

  }

  console.table(
    datos.partidos.map(p => ({
      Ronda: p.ronda,
      Local: p.local.nombre,
      GL: p.local.goles,
      GV: p.visitante.goles,
      Visitante: p.visitante.nombre,
    }))
  );

  return {

    ...datos,
    competicion: competicion.nombre,
    idCompeticion: competicion.idCompeticion,
    idGrupo: competicion.idGrupo,
    tipo: competicion.tipo,

  };

}

async function main() {

  console.log('Actualización de competiciones - UD Talavera');
  console.log('==========================================');

  const sesion = await crearSesion();

  try {

    const catalogo = await cargarCatalogoEquipos();

    const html = await descargarHTML(
      urlCompeticiones(),
      sesion,
      'h4.font-red'
    );

    const datos = extraerCompeticiones(
      html,
      TEMPORADA
    );

    console.table(
      datos.competiciones.map(c => ({
        Competicion: c.nombre,
        Tipo: c.tipo,
        ID: c.idCompeticion,
        Grupo: c.idGrupo,
      }))
    );

    const copa = [];
    const playoffs = [];

    for (const competicion of datos.competiciones) {

      if (competicion.tipo === 'copa') {

        copa.push(
          await procesarCompeticion(
            competicion,
            catalogo,
            sesion
          )
        );

      }

      if (
        competicion.tipo === 'ascenso' ||
        competicion.tipo === 'permanencia' ||
        competicion.tipo === 'eliminatoria'
      ) {

        playoffs.push(
          await procesarCompeticion(
            competicion,
            catalogo,
            sesion
          )
        );

      }

    }

    const datosLiga = JSON.parse(
      await fs.readFile(
        path.join(DATA_DIR, 'equipos.json'),
        'utf8'
      )
    );

    const idsLiga = new Set(
      datosLiga.equipos.map(e => e.id)
    );

    const equiposAdicionales = Array.from(
      new Map(
        Array.from(catalogo.values())
          .filter(e => !idsLiga.has(e.id))
          .map(e => [e.id, e])
      ).values()
    ).sort((a, b) => a.id - b.id);

    await guardarJSON('equipos-adicionales.json', {

      fuente: 'FEXFUTBOL',
      totalEquipos: equiposAdicionales.length,
      equipos: equiposAdicionales,

    });

    await guardarJSON('competiciones.json', datos);

    await guardarJSON('copa.json', {

      temporada: TEMPORADA,
      disponible: copa.length > 0,
      competiciones: copa,

    });

    await guardarJSON('playoffs.json', {

      temporada: TEMPORADA,
      disponible: playoffs.length > 0,
      competiciones: playoffs,

    });

    console.log('\n=== ACTUALIZACIÓN COMPLETADA ===\n');

    console.log('Competiciones:', datos.totalCompeticiones);
    console.log('Copa:', copa.length);
    console.log('Play-offs:', playoffs.length);

  } finally {

    await cerrarSesion(sesion);

  }

}

main().catch(error => {

  console.error('Error:', error.message);
  process.exitCode = 1;

});
