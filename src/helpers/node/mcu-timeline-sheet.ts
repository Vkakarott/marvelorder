import { deepmerge } from 'deepmerge-ts'

import type { MCUTimelineSheetRecord } from '~/src/helpers/types'
import {
    makeSlug,
} from '~/src/helpers/node/listing.ts'
import {
    findBestTimelineListingMatch,
    getExpectedMediaTypeFromOrderedEntry,
    matchesTimelineListing,
} from '~/src/helpers/node/timeline-matcher.ts'

// The sheet carries US dates, TMDB the earliest release anywhere. Films differ
// by up to 16 days across the catalog (The Amazing Spider-Man 2 is the widest).
export const sheetDayTolerance = 16

const reReleasePattern = /\s*\|\s*Re-Release\s*$/i
const standaloneEpisodePattern = /\s+Episode\s+\d+:.*$/

// Re-release rows and the episodes of a web series are not listings of their own.
function parseOrderedTitle ( sheetTitle: string ) {
    const rawTitle = sheetTitle.replace( reReleasePattern, '' )
    const [
        seasonedTitle,
        seasonParts = '',
    ] = rawTitle.split( ' Season ' )
    const listingTitle = seasonParts.length === 0 ? seasonedTitle.replace( standaloneEpisodePattern, '' ) : seasonedTitle

    const [
        seasonNumber = '',
        episodeParts = '',
    ] = seasonParts.split( ' Episode ' )

    const [
        episodeNumber = '',
        episodeTitle = '',
    ] = episodeParts.split( ': ' )

    return {
        listingTitle,
        seasonNumber,
        episodeNumber,
        episodeTitle,
    }
}

export function matchListingToOrdered ( listing, orderedEntry ) {
    return matchesTimelineListing( listing, {
        title: orderedEntry.title,
        date: orderedEntry.premiereDate,
        expectedMediaType: getExpectedMediaTypeFromOrderedEntry( orderedEntry ),
        dayTolerance: sheetDayTolerance,
    } )
}

export function matchOrderedEntryToSavedListing ( orderedEntry, savedListings ) {
    return findBestTimelineListingMatch( savedListings, {
        title: orderedEntry.title,
        date: orderedEntry.premiereDate,
        expectedMediaType: getExpectedMediaTypeFromOrderedEntry( orderedEntry ),
        dayTolerance: sheetDayTolerance,
    } )
}

type ParsedOrderedTitle = ReturnType<typeof parseOrderedTitle>

function makeEntryData ( entry: MCUTimelineSheetRecord, mcuTimelineOrder: number, parsedTitle: ParsedOrderedTitle, existingData: any ) {
    const { RELEASE_DATE } = entry
    const { listingTitle, seasonNumber, episodeNumber, episodeTitle } = parsedTitle
    const entryData: any = { title: listingTitle }

    // The first row of an entry sets its premiere date, order and type
    if ( !existingData?.premiereDate ) {
        entryData.mcuTimelineOrder = mcuTimelineOrder
        entryData.premiereDate = RELEASE_DATE
        entryData.timelineType = typeof entry.TYPE === 'string' ? makeSlug( entry.TYPE ) : makeSlug( JSON.stringify( entry.TYPE ) )
    }

    if ( seasonNumber.length > 0 ) {
        const existingEpisodeCount = existingData.seasons?.[ seasonNumber ]?.episodeCount || 0
        const episode = { title: episodeTitle, premiereDate: RELEASE_DATE, mcuTimelineOrder }
        const season: any = { episodeCount: existingEpisodeCount + 1, episodes: { [ episodeNumber ]: episode } }

        // Episode 1 dates the season
        if ( episodeNumber === '1' ) {
            season.mcuTimelineOrder = mcuTimelineOrder
            season.premiereDate = RELEASE_DATE
        }

        entryData.seasons = { [ seasonNumber ]: season }
    }

    return entryData
}

// A film or one-shot can share its title with a series (Agent Carter), so
// standalone rows and season rows are grouped apart and never merge.
function groupOrderData ( rawOrderData: MCUTimelineSheetRecord[] ) {
    const seriesEntries: Record<string, any> = {}
    const standaloneEntries: Record<string, any> = {}

    for ( const [ mcuTimelineOrder, entry ] of rawOrderData.entries() ) {
        const parsedTitle = parseOrderedTitle( entry.TITLE )
        const group = parsedTitle.seasonNumber.length > 0 ? seriesEntries : standaloneEntries
        const existingData = group[ parsedTitle.listingTitle ] || {}

        group[ parsedTitle.listingTitle ] = deepmerge( existingData, makeEntryData( entry, mcuTimelineOrder, parsedTitle, existingData ) )
    }

    return { seriesEntries, standaloneEntries }
}

// Keyed by title in sheet order; a standalone entry whose title a series also
// uses gets a suffixed key so the series keeps the plain title.
export function organizeOrderData ( rawOrderData: MCUTimelineSheetRecord[] ) {
    const { seriesEntries, standaloneEntries } = groupOrderData( rawOrderData )
    const keyedEntries = [
        ...Object.entries( seriesEntries ),
        ...Object.entries( standaloneEntries ).map( ( [ title, entry ] ) => [ title in seriesEntries ? `${ title } (standalone)` : title, entry ] ),
    ]

    keyedEntries.sort( ( [ , entryA ], [ , entryB ] ) => entryA.mcuTimelineOrder - entryB.mcuTimelineOrder )

    return Object.fromEntries( keyedEntries )
}

// Notes only matter below the details rows at the top of the sheet
const DETAILS_ROWS_COUNT = 30

function cleanSheetRecord ( record: MCUTimelineSheetRecord, recordIndex: number ) {
    const cleanedEntries = Object.entries( record )
        .filter( ( [ key ] ) => key.length > 0 )
        .map( ( [ key, value ] ) => {
            const isNotes = key.toLowerCase() === 'notes'
            const isBelowDetailsRows = recordIndex > DETAILS_ROWS_COUNT

            return [ key, isNotes && !isBelowDetailsRows ? '' : value ]
        } )

    return Object.fromEntries( cleanedEntries ) as unknown as MCUTimelineSheetRecord
}

// Apps Script reports failures as an HTML page; surface its visible message.
export function summarizeTextBody ( body: string, maxLength = 160 ): string {
    const visibleText = body
        .replace( /<(script|style)[\s\S]*?<\/\1>/gi, ' ' )
        .replace( /<[^>]+>/g, ' ' )
        .replace( /\s+/g, ' ' )
        .trim()

    return visibleText.slice( 0, maxLength ) || 'empty body'
}

export type SheetRecordsResult =
    | { ok: true, records: MCUTimelineSheetRecord[] }
    | { ok: false, reason: string }

// An invalid upstream payload must never replace the last known good sheet
export function parseSheetRecords ( data: unknown ): SheetRecordsResult {
    if ( typeof data === 'string' ) {
        return { ok: false, reason: `response is text instead of JSON: "${ summarizeTextBody( data ) }"` }
    }

    if ( data === null || typeof data !== 'object' ) {
        return { ok: false, reason: `response body is ${ data === null ? 'null' : typeof data }, expected an object` }
    }

    const { records } = data as { records?: unknown }

    if ( !Array.isArray( records ) ) {
        return { ok: false, reason: `"records" is ${ records === undefined ? 'missing' : typeof records }, expected an array` }
    }

    const validRecords = records.filter( ( record ) => record !== null && typeof record === 'object' )

    if ( validRecords.length === 0 ) {
        return { ok: false, reason: '"records" has no usable rows' }
    }

    return { ok: true, records: validRecords.map( cleanSheetRecord ) }
}
