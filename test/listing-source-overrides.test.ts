import { expect, test } from 'vitest'

import {
    getAuthoritativeReleaseDateOverride,
    normalizeListingObservation,
} from '~/src/helpers/node/listing-source-overrides.ts'
import {
    getListingFromFile,
    getSingleListingFromUrl,
} from '~/src/helpers/node/listing-files.ts'

test( 'Detail pages use the same release dates as the homepage', async () => {
    const eyesOfWakanda = await getSingleListingFromUrl( 'https://cinearc.example/pt-br/eyes-of-wakanda-241388/' )
    const punisherSpecial = await getSingleListingFromUrl( 'https://cinearc.example/pt-br/untitled-the-punisher-special-1439930/' )

    expect( eyesOfWakanda.first_air_date ).toBe( '2025-08-01' )
    expect( punisherSpecial.release_date ).toBe( '2026-05-12' )
} )

test( 'Detail pages use TMDB artwork when no artwork is defined in frontmatter', async () => {
    const eyesOfWakanda = await getSingleListingFromUrl( 'https://cinearc.example/pt-br/eyes-of-wakanda-241388/' )
    // Compare against the TMDB block of the same file, which the sync rewrites daily
    const { tmdb } = await getListingFromFile( './src/pages/pt-br/eyes-of-wakanda-241388.md' )

    expect( tmdb.poster_path ).toMatch( /^\/.+\.jpg$/ )
    expect( tmdb.backdrop_path ).toMatch( /^\/.+\.jpg$/ )
    expect( eyesOfWakanda.poster_path ).toBe( tmdb.poster_path )
    expect( eyesOfWakanda.backdrop_path ).toBe( tmdb.backdrop_path )
} )

test( 'Artwork explicitly defined in frontmatter takes precedence over TMDB artwork', () => {
    const normalizedListing = normalizeListingObservation(
        {
            id: 241388,
            title: 'Eyes of Wakanda',
            poster_path: '/custom-poster.jpg',
            backdrop_path: '/custom-backdrop.jpg',
        } as any,
        {
            poster_path: '/tmdb-poster.jpg',
            backdrop_path: '/tmdb-backdrop.jpg',
        } as any,
    )

    expect( normalizedListing.poster_path ).toBe( '/custom-poster.jpg' )
    expect( normalizedListing.backdrop_path ).toBe( '/custom-backdrop.jpg' )
} )

test( 'Listing observation normalization restores blank TMDB dates when frontmatter clears them', () => {
    const normalizedListing = normalizeListingObservation(
        {
            id: 241388,
            title: 'Eyes of Wakanda',
            first_air_date: '',
        } as any,
        {
            first_air_date: '2025-08-01',
        } as any,
    )

    expect( normalizedListing.first_air_date ).toBe( '2025-08-01' )
} )

test( 'Authoritative release date overrides replace stale or missing studio dates', () => {
    const spiderManOverride = getAuthoritativeReleaseDateOverride( {
        id: 969681,
    } )
    const beyondSpiderVerse = normalizeListingObservation(
        {
            id: 911916,
            title: 'Spider-Man: Beyond the Spider-Verse',
            release_date: '',
        } as any,
        {},
    )
    const brandNewDay = normalizeListingObservation(
        {
            id: 969681,
            title: 'Spider-Man: Brand New Day',
            release_date: '2026-07-29',
        } as any,
        {},
    )

    expect( spiderManOverride?.value ).toBe( '2026-07-31' )
    expect( beyondSpiderVerse.release_date ).toBe( '2027-06-18' )
    expect( brandNewDay.release_date ).toBe( '2026-07-31' )
} )

test( 'One-shots use their US home media release instead of the earliest foreign one', () => {
    const itemFortySeven = normalizeListingObservation(
        { id: 119569, title: 'Marvel One-Shot: Item 47', release_date: '2012-08-29' } as any,
        {},
    )
    const agentCarter = normalizeListingObservation(
        { id: 211387, title: 'Marvel One-Shot: Agent Carter', release_date: '2013-10-04' } as any,
        {},
    )

    expect( itemFortySeven.release_date ).toBe( '2012-09-25' )
    expect( agentCarter.release_date ).toBe( '2013-09-03' )
} )

test( 'Title-scoped studio dates resolve duplicate TMDB observations', () => {
    const doomsday = normalizeListingObservation(
        {
            id: 1003596,
            title: 'Avengers: Doomsday',
            release_date: '2026-12-16',
        } as any,
        {},
    )
    const oldPlaceholder = normalizeListingObservation(
        {
            id: 1003596,
            title: 'Avengers 5',
            release_date: '2026-04-29',
        } as any,
        {},
    )
    const visionQuest = normalizeListingObservation(
        {
            id: 213375,
            title: 'VisionQuest',
            first_air_date: '',
        } as any,
        {},
    )

    expect( doomsday.release_date ).toBe( '2026-12-18' )
    expect( oldPlaceholder.release_date ).toBe( '2026-04-29' )
    expect( visionQuest.first_air_date ).toBe( '2026-10-14' )
} )
