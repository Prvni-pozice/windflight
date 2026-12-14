// haze.js — opar, který houstne směrem dolů. Vestavěná mlha three.js zná jen
// vzdálenost: údolí i štíty ve stejné dálce bledly stejně. Skutečný opar leží
// při zemi — z výšky je dno údolí zastřené, hřebeny nad ním ostré a krajina
// tím dostane hloubku. Hustota klesá s výškou exponenciálně (škálová výška H)
// a integrál podél paprsku má uzavřený tvar, takže to nestojí skoro nic.
//
// Přepisuje sdílené kusy shaderu (ShaderChunk) → platí pro všechny vestavěné
// materiály s mlhou. Volat JEDNOU, než se cokoli vykreslí.
import * as THREE from 'three'

/** @param y0 výška „dna“ krajiny v metrech (tam je opar nejhustší) */
export function installHaze(y0, H = 1600) {
  const C = THREE.ShaderChunk
  if (!C.fog_pars_fragment.includes('vFogRay')) {
    C.fog_pars_vertex += '\n#ifdef USE_FOG\n\tvarying vec3 vFogRay;\n#endif'
    C.fog_pars_fragment += '\n#ifdef USE_FOG\n\tvarying vec3 vFogRay;\n#endif'
    // paprsek kamera → bod ve světových osách (mvPosition otočená zpět)
    C.fog_vertex += '\n#ifdef USE_FOG\n\tvFogRay = mvPosition.xyz * mat3( viewMatrix );\n#endif'
  }
  C.fog_fragment = /* glsl */`
#ifdef USE_FOG
	#ifdef FOG_EXP2
		float wfK = vFogRay.y / ${H.toFixed(1)};
		float wfT = abs( wfK ) < 0.001 ? 1.0 : ( 1.0 - exp( - wfK ) ) / wfK;
		float wfOd = fogDensity * length( vFogRay ) * exp( - ( cameraPosition.y - ${y0.toFixed(1)} ) / ${H.toFixed(1)} ) * wfT;
		// kvadratický člen z původní mlhy drží úplnou dálku: obzor musí splynout s oblohou
		float fogFactor = 1.0 - exp( - wfOd - 0.5 * fogDensity * fogDensity * vFogDepth * vFogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`
}
