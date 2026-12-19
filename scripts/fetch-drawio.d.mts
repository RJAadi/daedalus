/** What scripts/fetch-drawio.mjs exports, for the tests that import it. */

/** The files of the draw.io app left out when it is unpacked: paths, `dir/` folders, `*` and `**` wildcards. */
export declare const TRIM: readonly string[];

/** The file in the unpacked folder that records the TRIM list applied to it. */
export declare const TRIM_MARK: string;

/** Whether a path in the app (relative, `/`-separated) is left out. */
export declare function isTrimmed(path: string): boolean;
