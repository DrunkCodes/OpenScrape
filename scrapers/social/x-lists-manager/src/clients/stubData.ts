/**
 * Deterministic offline stub responses for X_DATA_API_STUB=1 — never touches
 * the network. Shapes mirror the real upstream envelopes so the normalizers,
 * pagination, and result extraction are exercised end to end.
 */

function stubUser(id: string, username: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id,
        username,
        name: `Stub ${username}`,
        followerCount: 1234,
        followingCount: 321,
        statusesCount: 5000,
        verified: false,
        isBlueVerified: false,
        ...extra,
    };
}

/** Public read endpoints (owner key). */
export function stubReadResponse(path: string, params?: Record<string, string>): unknown {
    const listId = params?.listId ?? '1234567890123456789';
    const hasCursor = Boolean(params?.cursor);

    if (path.includes('/list/details')) {
        return {
            data: {
                id: listId,
                name: 'Stub Watchlist',
                description: 'A stub list for local testing.',
                memberCount: 42,
                followerCount: 7,
                mode: 'Public',
                isPrivate: false,
                owner: stubUser('2000000000000000001', 'list_owner'),
                createdAt: new Date('2024-01-01T00:00:00.000Z').toISOString(),
            },
        };
    }

    if (path.includes('/list/tweets')) {
        // Second page is empty so pagination terminates deterministically.
        if (hasCursor) return { data: [], pagination: { nextCursor: null } };
        return {
            data: [
                {
                    id: '1100000000000000001',
                    text: `Stub list tweet for ${listId} with https://example.com link #stub`,
                    createdAt: new Date().toISOString(),
                    lang: 'en',
                    likeCount: 25,
                    replyCount: 3,
                    retweetCount: 4,
                    quoteCount: 1,
                    viewCount: 900,
                    bookmarkCount: 2,
                    type: 'tweet',
                    source: 'Twitter Web App',
                    hashtags: ['stub'],
                    urls: ['https://example.com'],
                    media: [
                        {
                            type: 'photo',
                            url: 'https://pbs.twimg.com/media/stub.jpg',
                            thumbnailUrl: 'https://pbs.twimg.com/media/stub_thumb.jpg',
                            width: 1200,
                            height: 675,
                        },
                    ],
                    card: {
                        name: 'summary_large_image',
                        url: 'https://t.co/stub',
                        bindingValues: {
                            title: 'Stub card title',
                            description: 'Stub card description',
                            domain: 'example.com',
                            thumbnailImageUrl: 'https://pbs.twimg.com/card_img/stub',
                        },
                    },
                    author: stubUser('111', 'listauthor', { verified: true }),
                },
                {
                    id: '1100000000000000002',
                    text: 'Another stub tweet, this one a reply',
                    createdAt: new Date().toISOString(),
                    lang: 'en',
                    likeCount: 2,
                    replyCount: 0,
                    retweetCount: 0,
                    type: 'reply',
                    source: 'Twitter for iPhone',
                    replyTo: { tweetId: '1100000000000000001', username: 'listauthor' },
                    author: stubUser('112', 'replier'),
                },
                {
                    id: '1100000000000000003',
                    // Retweet wrapper reports zeroed engagement — the original counts
                    // live on retweetedTweet and should win in the normalized row.
                    text: 'RT: an important original tweet',
                    createdAt: new Date().toISOString(),
                    lang: 'en',
                    likeCount: 0,
                    retweetCount: 88,
                    replyCount: 0,
                    quoteCount: 0,
                    viewCount: 12,
                    type: 'retweet',
                    author: stubUser('113', 'original_author', { verified: true }),
                    retweetedTweet: {
                        id: '1099999999999999999',
                        text: 'an important original tweet',
                        createdAt: new Date().toISOString(),
                        likeCount: 4200,
                        retweetCount: 88,
                        replyCount: 17,
                        quoteCount: 9,
                        viewCount: 512000,
                        author: stubUser('113', 'original_author', { verified: true }),
                    },
                },
                {
                    id: '1100000000000000004',
                    text: 'My take on this →',
                    createdAt: new Date().toISOString(),
                    lang: 'en',
                    likeCount: 12,
                    retweetCount: 1,
                    replyCount: 0,
                    quoteCount: 0,
                    viewCount: 300,
                    type: 'quote',
                    author: stubUser('114', 'quoter'),
                    quotedTweet: {
                        id: '1098888888888888888',
                        text: 'the tweet being quoted',
                        createdAt: new Date().toISOString(),
                        likeCount: 55,
                        author: stubUser('115', 'quoted_author'),
                    },
                },
            ],
            pagination: { nextCursor: 'stub_cursor_2' },
        };
    }

    if (path.includes('/list/members') || path.includes('/list/followers')) {
        if (hasCursor) return { data: [], pagination: { nextCursor: null } };
        const kind = path.includes('/list/members') ? 'member' : 'follower';
        return {
            data: [
                stubUser('1200000000000000001', `list_${kind}_one`),
                stubUser('1200000000000000002', `list_${kind}_two`, { verified: true }),
            ],
            pagination: { nextCursor: 'stub_cursor_2' },
        };
    }

    if (path.includes('/user/by-usernames')) {
        const names = (params?.usernames ?? 'stub_user').split(',').filter(Boolean);
        return {
            data: names.map((username, i) => stubUser(`200000000000000000${i + 1}`, username.trim())),
        };
    }

    if (path.includes('/user/by-username')) {
        return { data: stubUser('2000000000000000001', params?.username ?? 'stub_user') };
    }

    return { data: [] };
}

/** Authenticated write endpoints (authToken + proxy in body). */
export function stubWriteResponse(path: string, body: Record<string, unknown>): unknown {
    if (path.includes('/list/create')) {
        return {
            data: {
                id: '3001357893980619073',
                action: 'create_list',
                success: true,
                name: (body.name as string) ?? 'Stub List',
                description: (body.description as string) ?? '',
                mode: body.isPrivate === false ? 'Public' : 'Private',
                memberCount: 0,
            },
        };
    }

    if (path.includes('/list/update')) {
        return {
            data: {
                id: (body.listId as string) ?? '3001357893980619073',
                action: 'update_list',
                success: true,
                metadata: { list_id: body.listId },
            },
        };
    }

    if (path.includes('/list/delete')) {
        return {
            data: {
                id: (body.listId as string) ?? '3001357893980619073',
                action: 'delete_list',
                success: true,
                metadata: { list_id: body.listId },
            },
        };
    }

    if (path.includes('/list/add-member') || path.includes('/list/remove-member')) {
        return {
            data: {
                id: (body.userId as string) ?? '10017528',
                action: path.includes('add-member') ? 'add_list_member' : 'remove_list_member',
                success: true,
                metadata: { user_id: body.userId, list_id: body.listId },
            },
        };
    }

    return { data: { id: '1000000000000000001', action: 'stub', success: true, metadata: {} } };
}
