import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faArrowRight, faBookOpen, faCompass, faForwardStep, faMap, faMapLocationDot, faMagnifyingGlass, faCircleInfo, faXmark } from '@fortawesome/free-solid-svg-icons'
import 'leaflet/dist/leaflet.css'
import './App.css'
import { loadBoundaries, boundarySources } from './lib/geography/boundaries'
import { listChildren } from './lib/geography/psgc'
import type { BoundaryFeature, GeoLevel, Geography } from './lib/geography/types'

type ViewState = { level: GeoLevel; parent: Geography | null; features: BoundaryFeature[] }
const levelLabels: Record<GeoLevel, string> = { region: 'Regions', province: 'Provinces', municipality: 'Cities / Municipalities', barangay: 'Barangays' }
const property = (feature: BoundaryFeature, key: string) => String(feature.properties[key] ?? '')
const featureCode = (feature: BoundaryFeature) => property(feature, 'psgc_code')
const featureName = (feature: BoundaryFeature) => property(feature, 'psgc_name') || property(feature, 'ADM1ALT1EN') || property(feature, 'ADM2_EN') || property(feature, 'ADM3_EN') || property(feature, 'ADM4_EN')
const toLeafletFeature = (feature: BoundaryFeature): GeoJSON.Feature => ({ type: 'Feature', properties: feature.properties, geometry: feature.geometry as GeoJSON.Geometry })
const regionLabels: Record<string, string> = { '01': 'Region I', '02': 'Region II', '03': 'Region III', '04': 'Region IV-A', '05': 'Region V', '06': 'Region VI', '07': 'Region VII', '08': 'Region VIII', '09': 'Region IX', '10': 'Region X', '11': 'Region XI', '12': 'Region XII', '13': 'NCR', '14': 'CAR', '15': 'BARMM', '16': 'Region XIII', '17': 'MIMAROPA' }
function App() {
  const mapElement = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.GeoJSON | null>(null)
  const barangayLayerRef = useRef<L.GeoJSON | null>(null)
  const preloadedRef = useRef<Record<GeoLevel, BoundaryFeature[]> | null>(null)
  const municipalityTypesRef = useRef<Map<string, string>>(new Map())
  const navigationIdRef = useRef(0)
  const barangayLoadIdRef = useRef(0)
  const fittedViewRef = useRef<ViewState | null>(null)
  const [view, setView] = useState<ViewState>({ level: 'region', parent: null, features: [] })
  const [trail, setTrail] = useState<Geography[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingLevel, setLoadingLevel] = useState<GeoLevel>('region')
  const [enteredAtlas, setEnteredAtlas] = useState(() => {
    try {
      return window.sessionStorage.getItem('philgeobase-entered') === 'true'
    } catch {
      return false
    }
  })
  const [loadingBarangays, setLoadingBarangays] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const [error, setError] = useState('')
  const [selectedPlace, setSelectedPlace] = useState<BoundaryFeature | null>(null)
  const [selectedPlaceLevel, setSelectedPlaceLevel] = useState<GeoLevel | null>(null)
  const [detailSideOpen, setDetailSideOpen] = useState(false)
  const [activeMunicipality, setActiveMunicipality] = useState<BoundaryFeature | null>(null)
  const [selectedBarangays, setSelectedBarangays] = useState<BoundaryFeature[]>([])
  const [regionScope, setRegionScope] = useState<Geography | null>(null)
  const [showMunicipalityScope, setShowMunicipalityScope] = useState(false)
  const [showCities, setShowCities] = useState(true)
  const [showMunicipalities, setShowMunicipalities] = useState(true)
  const [showBarangays, setShowBarangays] = useState(false)
  const [typesReady, setTypesReady] = useState(false)
  const [typeVersion, setTypeVersion] = useState(0)
  const selectedCode = selectedPlace ? featureCode(selectedPlace) : ''

  const displayedLevel: GeoLevel = view.level
  const featuresBeforeTypeFilter = view.features
  const visibleFeatures = displayedLevel === 'municipality' ? featuresBeforeTypeFilter.filter((feature) => {
    const type = municipalityTypesRef.current.get(featureCode(feature))
    if (type === 'City') return showCities
    if (type === 'Mun') return showMunicipalities
    return showCities || showMunicipalities
  }) : featuresBeforeTypeFilter

  useEffect(() => {
    const map = L.map(mapElement.current!, { zoomControl: false, attributionControl: false, preferCanvas: false, worldCopyJump: false, minZoom: 2, maxZoom: 18, fadeAnimation: false, zoomAnimation: true, markerZoomAnimation: false })
    mapRef.current = map
    return () => { map.remove(); mapRef.current = null }
  }, [])

  useEffect(() => {
    let disposed = false
    const initialize = async () => {
      try {
        const regions = await loadBoundaries('region')
        if (disposed) return
        const data = { region: regions, province: [], municipality: [], barangay: [] } as Record<GeoLevel, BoundaryFeature[]>
        preloadedRef.current = data
        await changeLevel('region', null, [])
      } catch (cause) {
        if (!disposed) {
          setError(cause instanceof Error ? cause.message : 'Unable to load boundary data')
          setLoading(false)
        }
      }
    }
    void initialize()
    return () => { disposed = true }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    layerRef.current?.removeFrom(map)
    if (showBarangays) return
    if (!visibleFeatures.length) return
    const collection: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: visibleFeatures.map(toLeafletFeature) }
    let featureIndex = 0
    const layer = L.geoJSON(collection, {
      style: (feature) => styleFor(
        displayedLevel,
        String(feature?.properties?.psgc_code ?? ''),
      ),
      onEachFeature: (_feature, featureLayer) => {
        const boundary = visibleFeatures[featureIndex++]
        const name = displayedLevel === 'region' ? regionName(boundary) : featureName(boundary)
        const path = featureLayer as L.Path
        const element = path.getElement?.()
        element?.setAttribute('tabindex', '-1')
        featureLayer.bindTooltip(`<span>${hoverContext(boundary)}</span><strong>${name}</strong><small>PSGC ${featureCode(boundary)}</small>`, {
          direction: 'top',
          offset: [0, -10],
          sticky: true,
          opacity: 1,
          className: 'place-hover-tooltip',
        })
        featureLayer.on({
          mouseover: (event) => { (event.target as L.Path).setStyle(hoverStyle(displayedLevel)) },
          mouseout: (event) => { (event.target as L.Path).setStyle(styleFor(displayedLevel, featureCode(boundary))) },
          click: (event) => { event.originalEvent.stopPropagation(); (element as unknown as HTMLElement | null)?.blur?.(); void openBoundary(boundary, displayedLevel) },
        })
      },
    }).addTo(map)
    layerRef.current = layer
    const bounds = layer.getBounds()
    if (bounds.isValid() && fittedViewRef.current !== view) {
      map.fitBounds(bounds, { padding: [42, 42], maxZoom: displayedLevel === 'barangay' ? 13 : displayedLevel === 'municipality' ? 10 : 7, animate: true })
      fittedViewRef.current = view
    }
    return () => { layer.removeFrom(map); if (layerRef.current === layer) layerRef.current = null }
  }, [view, showCities, showMunicipalities, showMunicipalityScope, regionScope?.code, typeVersion, showBarangays, selectedCode])

  useEffect(() => {
    const region = regionScope
    let disposed = false
    if (!region) return
    setTypesReady(false)
    void listChildren(region).then((provinces) => {
      if (disposed) return
      void Promise.all(provinces.map((province) => listChildren(province))).then((groups) => {
        if (disposed) return
        for (const place of groups.flat()) municipalityTypesRef.current.set(place.code, place.type ?? '')
        setTypesReady(true)
        setTypeVersion((version) => version + 1)
      }).catch(() => {
        if (!disposed) { setTypesReady(true); setTypeVersion((version) => version + 1) }
      })
    }).catch(() => {
      if (!disposed) { setTypesReady(true); setTypeVersion((version) => version + 1) }
    })
    return () => { disposed = true }
  }, [regionScope?.code])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !showBarangays || !selectedBarangays.length) {
      barangayLayerRef.current?.remove()
      barangayLayerRef.current = null
      return
    }
    barangayLayerRef.current?.remove()
    const boundaries = new Map(selectedBarangays.map((feature) => [featureCode(feature), feature]))
    const collection: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: selectedBarangays.map(toLeafletFeature) }
    const layer = L.geoJSON(collection, {
      style: (feature) => {
        const code = String(feature?.properties?.psgc_code ?? '')
        return code === selectedCode
          ? { color: '#f97316', weight: 3, fillColor: '#fb923c', fillOpacity: .72, bubblingMouseEvents: false }
          : { color: '#315f73', weight: 1, fillColor: '#fffdf7', fillOpacity: .88, bubblingMouseEvents: false }
      },
      onEachFeature: (feature, featureLayer) => {
        const boundary = boundaries.get(String(feature.properties?.psgc_code ?? ''))
        if (!boundary) return
        const path = featureLayer as L.Path
        const element = path.getElement?.()
        element?.setAttribute('tabindex', '-1')
        featureLayer.bindTooltip(`<span>${hoverContext(boundary)}</span><strong>${featureName(boundary)}</strong><small>PSGC ${featureCode(boundary)}</small>`, {
          direction: 'top',
          offset: [0, -10],
          sticky: true,
          opacity: 1,
          className: 'place-hover-tooltip',
        })
        featureLayer.on({
          mouseover: (event) => { (event.target as L.Path).setStyle({ color: '#123f4b', weight: 2.4, fillColor: '#fb923c', fillOpacity: .96 }) },
          mouseout: (event) => {
            (event.target as L.Path).setStyle(featureCode(boundary) === selectedCode
              ? { color: '#f97316', weight: 3, fillColor: '#fb923c', fillOpacity: .72 }
              : { color: '#315f73', weight: 1, fillColor: '#fffdf7', fillOpacity: .88 })
          },
          click: (event) => { event.originalEvent.preventDefault(); event.originalEvent.stopPropagation(); (element as unknown as HTMLElement | null)?.blur?.(); setSelectedPlace(boundary); setSelectedPlaceLevel('barangay'); setDetailSideOpen(true) },
        })
      },
    }).addTo(map)
    barangayLayerRef.current = layer
    return () => { layer.remove(); if (barangayLayerRef.current === layer) barangayLayerRef.current = null }
  }, [showBarangays, selectedBarangays, selectedCode])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !detailSideOpen) return
    const frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }))
    return () => cancelAnimationFrame(frame)
  }, [detailSideOpen])

  function styleFor(level: GeoLevel = view.level, code = '') {
    if (code && code === selectedCode) {
      return { color: '#f97316', weight: level === 'barangay' ? 3 : 3.5, opacity: 1, fill: true, fillColor: '#fb923c', fillOpacity: level === 'barangay' ? .72 : .68 }
    }
    return { color: level === 'barangay' ? '#315f73' : '#315f73', weight: level === 'barangay' ? 0.9 : 1.2, opacity: 0.95, fill: true, fillColor: level === 'barangay' ? '#fffdf7' : '#fffdf7', fillOpacity: 0.88 }
  }
  function hoverStyle(level: GeoLevel) { return { color: '#123f4b', weight: level === 'barangay' ? 2 : 2.8, fillColor: '#fb923c', fillOpacity: .96 } }
  function regionName(feature: BoundaryFeature) {
    const sourceName = property(feature, 'ADM1_EN') || property(feature, 'ADM1ALT1EN') || 'Region'
    const code = (property(feature, 'ADM1_PCODE') || featureCode(feature)).replace(/^PH/, '').slice(0, 2)
    const label = regionLabels[code]
    return label || sourceName.replace(/\s*\(Philippines\)\s*$/i, '')
  }
  function hoverContext(feature: BoundaryFeature) {
    const region = regionName(feature)
    const province = property(feature, 'ADM2_EN') || property(feature, 'adm2_en')
    const municipality = property(feature, 'ADM3_EN') || property(feature, 'adm3_en')
    return municipality ? `${region} · ${municipality}` : province ? `${region} · ${province}` : region
  }

  function ancestor(boundary: BoundaryFeature, level: 'region' | 'province'): Geography {
    const code = featureCode(boundary).replace(/^PH/, '')
    if (level === 'region') return { code: property(boundary, 'ADM1_PCODE').replace(/^PH/, '') || code.slice(0, 2), name: regionName(boundary), level }
    return { code: property(boundary, 'ADM2_PCODE').replace(/^PH/, '') || code.slice(0, 5), name: property(boundary, 'ADM2_EN') || 'Province', level }
  }

  async function openMunicipalityBoundary(boundary: BoundaryFeature) {
    const municipality: Geography = { code: featureCode(boundary), name: featureName(boundary), level: 'municipality' }
    const region = ancestor(boundary, 'region')
    const nextTrail = [region, ancestor(boundary, 'province'), municipality]
    setSelectedPlace(boundary)
    setSelectedPlaceLevel('municipality')
    setDetailSideOpen(true)
    setActiveMunicipality(boundary)
    setRegionScope(region)
    setTrail(nextTrail)
    if (showBarangays) {
      const loadId = ++barangayLoadIdRef.current
      setLoadingBarangays(true)
      try {
        const barangays = await loadBoundaries('barangay', municipality.code)
        if (loadId === barangayLoadIdRef.current) setSelectedBarangays(barangays)
      } finally {
        if (loadId === barangayLoadIdRef.current) setLoadingBarangays(false)
      }
    }
    const bounds = L.geoJSON(toLeafletFeature(boundary)).getBounds()
    if (bounds.isValid() && mapRef.current) mapRef.current.fitBounds(bounds, { padding: [72, 72], maxZoom: 10, animate: true })
  }

  async function toggleBarangayFilter() {
    const next = !showBarangays
    setShowBarangays(next)
    if (!next || !activeMunicipality) {
      barangayLoadIdRef.current++
      setLoadingBarangays(false)
      setSelectedBarangays([])
      if (selectedPlaceLevel === 'barangay') { setSelectedPlace(activeMunicipality); setSelectedPlaceLevel(activeMunicipality ? 'municipality' : null) }
      return
    }
    setLoadingBarangays(true)
    const loadId = ++barangayLoadIdRef.current
    const municipalityCode = featureCode(activeMunicipality)
    try {
      const barangays = await loadBoundaries('barangay', municipalityCode)
      if (loadId === barangayLoadIdRef.current) setSelectedBarangays(barangays)
    } catch (cause) {
      if (loadId === barangayLoadIdRef.current) setError(cause instanceof Error ? cause.message : 'Unable to load barangay boundaries')
    } finally {
      if (loadId === barangayLoadIdRef.current) setLoadingBarangays(false)
    }
  }

  async function openBoundary(boundary: BoundaryFeature, level: GeoLevel = view.level) {
    const geography: Geography = { code: featureCode(boundary), name: featureName(boundary), level }
    if (level === 'barangay') {
      setSelectedPlace(boundary)
      setSelectedPlaceLevel('barangay')
      setDetailSideOpen(true)
      return
    }
    const nextTrail = [...trail, geography]
    if (level === 'municipality') {
      await openMunicipalityBoundary(boundary)
      return
    }
    if (level === 'region') {
      setRegionScope(geography)
      await changeLevel('municipality', geography, [geography])
      return
    }
    await changeLevel('municipality', geography, nextTrail)
  }

  async function changeLevel(level: GeoLevel, parent: Geography | null, nextTrail: Geography[]) { const navigationId = ++navigationIdRef.current; setLoadingLevel(level); setLoading(true); setError(''); try { const features = await loadBoundaries(level, parent?.code); if (navigationId !== navigationIdRef.current) return; setView({ level, parent, features }); setTrail(nextTrail) } catch (cause) { if (navigationId === navigationIdRef.current) setError(cause instanceof Error ? cause.message : 'Unable to load boundaries') } finally { if (navigationId === navigationIdRef.current) setLoading(false) } }
  function enterAtlas() {
    setEnteredAtlas(true)
    try {
      window.sessionStorage.setItem('philgeobase-entered', 'true')
    } catch {
      // The atlas remains usable when session storage is unavailable.
    }
    const map = mapRef.current
    if (map) {
      map.invalidateSize({ pan: false })
      if (fittedViewRef.current) {
        const bounds = layerRef.current?.getBounds()
        if (bounds?.isValid()) map.fitBounds(bounds, { padding: [42, 42], maxZoom: 7, animate: true })
      }
    }
  }
  async function goToRegionView() {
    if (!regionScope) return
    setDetailSideOpen(false)
    setSelectedPlace(null)
    setSelectedPlaceLevel(null)
    setActiveMunicipality(null)
    setSelectedBarangays([])
    setShowBarangays(false)
    setShowMunicipalityScope(false)
    await changeLevel('municipality', regionScope, [regionScope])
  }
  async function goToFullMap() {
    setDetailSideOpen(false)
    setSelectedPlace(null)
    setSelectedPlaceLevel(null)
    setActiveMunicipality(null)
    setSelectedBarangays([])
    setShowBarangays(false)
    setShowMunicipalityScope(false)
    setRegionScope(null)
    await changeLevel('region', null, [])
  }
  async function goTo(index: number) {
    setDetailSideOpen(false)
    setSelectedPlace(null)
    setSelectedPlaceLevel(null)
    setActiveMunicipality(null)
    setSelectedBarangays([])
    setShowBarangays(false)
    setShowMunicipalityScope(false)
    const target = index < 0 ? null : trail[index]
    setRegionScope(target?.level === 'region' ? target : target ? trail[0] ?? null : null)
    if (target?.level === 'region') {
      await changeLevel('municipality', target, trail.slice(0, index + 1))
      return
    }
    const level: GeoLevel = target ? target.level : 'region'
    const parent = target ? trail[index - 1] ?? null : null
    await changeLevel(level, parent, index < 0 ? [] : trail.slice(0, index))
  }

  return <main className={`map-experience${enteredAtlas ? '' : ' is-splashed'}`}>
    <header className="minimal-header"><a className="wordmark" href="#top"><span className="flag" aria-label="Philippine flag" /><span>PHILIPPINE<br /><b>GEOBASE</b></span></a></header>
    <section className="map-stage" id="top">
      <div className="stage-top"><p className="kicker">Explore the archipelago</p><h1>{view.parent ? view.parent.name.replace(/^Region [IVXLC]+ \(/, '').replace(/\)$/, '') : 'Philippines'}</h1><div className="breadcrumbs">{trail.length > 0 && <><button onClick={() => void goTo(-1)}>PHILIPPINES</button>{trail.map((item, index) => <span key={`${item.level}-${item.code}`}><b>/</b><button onClick={() => void goTo(index)}>{item.name.replace(/^Region [IVXLC]+ \(/, '').replace(/\)$/, '')}</button></span>)}</>}</div></div>
      <div className={`map-wrap${detailSideOpen ? ' has-side-panel' : ''}`}>
        <div className="brand-stamp"><strong>PHILIPPINE GEOBASE</strong><small>PSGC · ADMINISTRATIVE BOUNDARIES</small></div>
        {regionScope && <div className="map-filters" aria-label="Boundary filters">
          <button className={showCities ? 'is-active' : ''} aria-pressed={showCities} disabled={!typesReady || showBarangays} onClick={() => { setShowCities((value) => showMunicipalityScope ? !value : true); setShowMunicipalityScope(true) }}><i /> Cities</button>
          <button className={showMunicipalities ? 'is-active' : ''} aria-pressed={showMunicipalities} disabled={!typesReady || showBarangays} onClick={() => { setShowMunicipalities((value) => showMunicipalityScope ? !value : true); setShowMunicipalityScope(true) }}><i /> Municipalities</button>
          <button className={showBarangays ? 'is-active' : ''} aria-pressed={showBarangays} disabled={!activeMunicipality} onClick={() => void toggleBarangayFilter()}><i /> Barangays</button>
        </div>}
        <div className="map-info"><span>{levelLabels[displayedLevel].toUpperCase()}</span><strong>{visibleFeatures.length.toLocaleString()} boundaries</strong><small>CLICK A BOUNDARY TO EXPLORE</small></div>
        <div ref={mapElement} className="leaflet-map" aria-label={`Interactive map showing Philippine ${levelLabels[displayedLevel].toLowerCase()}`} />
        {trail.length > 0 && <nav className="map-filters map-view-actions" aria-label="Map view navigation">
          {regionScope && <button onClick={() => void goToRegionView()}>Region view</button>}
          <button onClick={() => void goToFullMap()}>Full map</button>
        </nav>}
        {showBarangays && activeMunicipality && <div className="map-exploration"><span>EXPLORING</span><strong>{featureName(activeMunicipality)}</strong><small>PSGC {featureCode(activeMunicipality)}</small></div>}
        {loadingBarangays && activeMunicipality && <div className="atlas-toast"><span>BOUNDARY INDEX</span><strong>Plotting barangays</strong><small>{featureName(activeMunicipality)} · PSGC {featureCode(activeMunicipality)}</small></div>}
        {loading && <div className={`map-state${preloadedRef.current ? '' : ' map-loading-intro'}`}><span>PHILIPPINE GEOBASE</span><strong>{preloadedRef.current ? `LOADING ${levelLabels[loadingLevel].toUpperCase()}` : 'LOADING PHILIPPINE COORDINATES'}</strong><small>PSGC · ADMINISTRATIVE BOUNDARY DATA</small></div>}
        {error && <div className="map-state error">{error}</div>}
        <div className="map-scale">DRAG TO PAN · SCROLL TO ZOOM</div>
        <button className="atlas-info-button" aria-label="About this atlas and navigation" title="Atlas information" onClick={() => setInfoOpen(true)}><FontAwesomeIcon icon={faCircleInfo} aria-hidden="true" /></button>
      </div>
    </section>
    {detailSideOpen && selectedPlace && (selectedPlaceLevel === 'barangay' || selectedPlaceLevel === 'municipality') && <aside className="place-sidecard" aria-label={`${selectedPlaceLevel} details`}>
      <div className="sidecard-top"><span><i /> PHILIPPINE GEOBASE · PSGC</span><button className="sidecard-close" aria-label="Close place details" onClick={() => setDetailSideOpen(false)}>×</button></div>
      <p className="sidecard-kind">{selectedPlaceLevel === 'barangay' ? 'BARANGAY' : 'CITY / MUNICIPALITY'}</p>
      <h2>{featureName(selectedPlace)}</h2>
      <p className="sidecard-context">{hoverContext(selectedPlace)}</p>
      <div className="sidecard-field"><span>PSGC CODE</span><strong>{featureCode(selectedPlace) || 'Not supplied'}</strong></div>
      <div className="sidecard-field"><span>PROVINCE</span><strong>{property(selectedPlace, 'ADM2_EN') || property(selectedPlace, 'adm2_en') || (selectedPlaceLevel === 'barangay' ? property(selectedPlace, 'adm2_en') : '') || 'Not applicable / HUC'}</strong></div>
      <div className="sidecard-field"><span>MUNICIPALITY / CITY</span><strong>{property(selectedPlace, 'ADM3_EN') || property(selectedPlace, 'adm3_en') || (selectedPlaceLevel === 'municipality' ? featureName(selectedPlace) : '') || 'Not supplied'}</strong></div>
      {selectedPlaceLevel === 'municipality' && <button className="sidecard-action" onClick={() => void toggleBarangayFilter()}>{showBarangays ? 'CLOSE BARANGAYS' : 'EXPLORE BARANGAYS'}<span>→</span></button>}
      {selectedPlaceLevel === 'barangay' && activeMunicipality && <button className="sidecard-action" onClick={() => { setSelectedPlace(activeMunicipality); setSelectedPlaceLevel('municipality') }}>BACK TO {featureName(activeMunicipality).toUpperCase()}<span>←</span></button>}
      <div className="sidecard-source"><span>DATA SOURCE</span><strong>{boundarySources.provenance}</strong><small>Boundary data · 2023-4Q source</small></div>
    </aside>}
    <footer className="map-footer"><span>PHILIPPINE GEOBASE</span><span>Click a region, province, or city to explore.</span></footer>
    {infoOpen && <div className="atlas-info-backdrop" onClick={() => setInfoOpen(false)}>
      <section className="atlas-info-dialog" role="dialog" aria-modal="true" aria-labelledby="atlas-info-title" onClick={(event) => event.stopPropagation()}>
        <div className="atlas-info-heading"><h2 id="atlas-info-title">About this atlas</h2><button aria-label="Close information" onClick={() => setInfoOpen(false)}><FontAwesomeIcon icon={faXmark} aria-hidden="true" /></button></div>
        <p className="atlas-info-intro">A public-data field guide to the Philippine archipelago. Browse administrative boundaries from region to barangay, find places in their geographic hierarchy, and read the PSGC codes attached to each boundary.</p>
        <h3 className="atlas-info-section-title">Choose a path through the map</h3>
        <ol className="atlas-instructions">
          <li><FontAwesomeIcon className="atlas-instruction-icon" icon={faMap} aria-hidden="true" /><b>Choose</b><span>Select a region to see its provinces and administrative boundaries.</span></li>
          <li><FontAwesomeIcon className="atlas-instruction-icon" icon={faMagnifyingGlass} aria-hidden="true" /><b>Find</b><span>Open a province or use Cities / Municipalities to narrow the selected region.</span></li>
          <li><FontAwesomeIcon className="atlas-instruction-icon" icon={faCompass} aria-hidden="true" /><b>Explore</b><span>Choose a city or municipality, then open its barangays from the place details.</span></li>
          <li><FontAwesomeIcon className="atlas-instruction-icon" icon={faBookOpen} aria-hidden="true" /><b>Read</b><span>Hover over a boundary to see its name and PSGC code. Drag to pan and scroll to zoom.</span></li>
        </ol>
        <h3 className="atlas-info-section-title">Purpose &amp; data</h3>
        <p className="atlas-info-purpose">The atlas brings public boundary geometry and geographic classifications together in an interactive reference. It is intended for exploration and learning, not as a substitute for official records or legal boundary determinations.</p>
        <div className="atlas-credits">
          <div><span>BOUNDARY GEOMETRY · PSGC SNAPSHOT {boundarySources.version}</span><a href="https://github.com/bendlikeabamboo/barangay-boundaries-repository" target="_blank" rel="noreferrer">Manuel Balmeo · Barangay Boundaries Repository</a><small>Boundary polygons are derived from NAMRIA administrative shapefiles and enriched with PSA Philippine Standard Geographic Code (PSGC) records. Repository code: MIT.</small></div>
          <div><span>LIVE PSGC LOOKUP</span><a href="https://psgc.cloud/" target="_blank" rel="noreferrer">PSGC Cloud · John Joshua A. Lipio</a><small>A community-maintained API used to look up geographic classifications.</small></div>
          <div><span>PUBLIC RECORDS &amp; VERIFICATION</span><p><a href="https://psa.gov.ph/classification/psgc/" target="_blank" rel="noreferrer">Philippine Statistics Authority (PSA)</a><span> · </span><a href="https://namria.gov.ph/" target="_blank" rel="noreferrer">NAMRIA</a></p><small>For authoritative or legal use, confirm details with the responsible government agencies.</small></div>
        </div>
      </section>
    </div>}
    {!enteredAtlas && <section className="atlas-splash" aria-label="Philippine GeoBase intro">
      <div className="splash-grid">
        <FontAwesomeIcon icon={faMapLocationDot} aria-hidden="true" />
        <span>PHILIPPINE ARCHIPELAGO</span>
      </div>
      <div className="splash-copy"><p>A field guide to Philippine geography</p><h2>Philippine<br /><em>GeoBase</em></h2><p className="splash-description">Browse administrative boundaries from region to barangay.</p><p className="splash-note">2023–2024 · PSA PSGC / NAMRIA / OCHA COD-AB</p>
        <div className="splash-actions">
          <button className="splash-enter" disabled={loading} onClick={enterAtlas}><span>{loading ? 'Preparing the map…' : 'Explore the map'}</span><FontAwesomeIcon icon={faArrowRight} aria-hidden="true" /></button>
          <button className="splash-skip" type="button" disabled={loading} onClick={enterAtlas}><FontAwesomeIcon icon={faForwardStep} aria-hidden="true" /> Skip introduction</button>
        </div>
        {error && <small className="splash-error">{error}</small>}
      </div>
    </section>}
  </main>
}
export default App
