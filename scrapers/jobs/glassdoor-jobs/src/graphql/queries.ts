export const JOB_SEARCH_QUERY = `
query JobSearchResultsQuery(
    $excludeJobListingIds: [Long!],
    $keyword: String,
    $locationId: Int,
    $locationType: LocationTypeEnum,
    $numJobsToShow: Int!,
    $pageCursor: String,
    $pageNumber: Int,
    $filterParams: [FilterParams],
    $originalPageUrl: String,
    $seoFriendlyUrlInput: String,
    $parameterUrlInput: String,
    $seoUrl: Boolean
) {
    jobListings(
        contextHolder: {
            searchParams: {
                excludeJobListingIds: $excludeJobListingIds,
                keyword: $keyword,
                locationId: $locationId,
                locationType: $locationType,
                numPerPage: $numJobsToShow,
                pageCursor: $pageCursor,
                pageNumber: $pageNumber,
                filterParams: $filterParams,
                originalPageUrl: $originalPageUrl,
                seoFriendlyUrlInput: $seoFriendlyUrlInput,
                parameterUrlInput: $parameterUrlInput,
                seoUrl: $seoUrl,
                searchType: SR
            }
        }
    ) {
        jobListings {
            ...JobView
            __typename
        }
        paginationCursors {
            cursor
            pageNumber
            __typename
        }
        totalJobsCount
        __typename
    }
}

fragment JobView on JobListingSearchResult {
    jobview {
        header {
            adOrderSponsorshipLevel
            advertiserType
            ageInDays
            divisionEmployerName
            easyApply
            employer {
                id
                name
                shortName
                __typename
            }
            employerNameFromSearch
            goc
            gocId
            jobLink
            jobTitleText
            locationName
            locationType
            locId
            payCurrency
            payPeriod
            payPeriodAdjustedPay {
                p10
                p50
                p90
                __typename
            }
            rating
            salarySource
            sponsored
            __typename
        }
        job {
            description
            jobTitleId
            listingId
            jobTitleText
            __typename
        }
        overview {
            shortName
            squareLogoUrl
            __typename
        }
        __typename
    }
    __typename
}
`;

export const JOB_DETAIL_QUERY = `
query JobDetailQuery($jl: Long!, $queryString: String, $pageTypeEnum: PageTypeEnum) {
    jobview: jobView(
        listingId: $jl
        contextHolder: { queryString: $queryString, pageTypeEnum: $pageTypeEnum }
    ) {
        job {
            description
            jobTitleId
            listingId
            jobTitleText
            __typename
        }
        header {
            adOrderSponsorshipLevel
            advertiserType
            divisionEmployerName
            employerNameFromSearch
            goc
            gocId
            jobLink
            jobTitleText
            locationName
            locationType
            locId
            ageInDays
            easyApply
            rating
            salarySource
            sponsored
            employer {
                id
                name
                shortName
                __typename
            }
            __typename
        }
        overview {
            shortName
            squareLogoUrl
            __typename
        }
        __typename
    }
}
`;

export const FALLBACK_CSRF_TOKEN =
    'Ft6oHEWlRZrxDww95Cpazw:0pGUrkb2y3TyOpAIqF2vbPmUXoXVkD3oEGDVkvfeCerceQ5-n8mBg3BovySUIjmCPHCaW0H2nQVdqzbtsYqf4Q:wcqRqeegRUa9MVLJGyujVXB7vWFPjdaS1CtrrzJq-ok';