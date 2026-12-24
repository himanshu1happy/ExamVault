let vercelWaitUntil = null;

try {
    const vercelFunctions = require('@vercel/functions');
    if (vercelFunctions && typeof vercelFunctions.waitUntil === 'function') {
        vercelWaitUntil = vercelFunctions.waitUntil;
    }
} catch (err) {
    // Optional dependency outside Vercel runtime
}

/**
 * Schedules a background promise safely.
 * On Vercel serverless, wraps the promise with waitUntil() so execution finishes
 * even after the HTTP response has been sent.
 *
 * @param {Promise<any>} promise
 * @returns {Promise<any>}
 */
const runInBackground = (promise) => {
    const safePromise = Promise.resolve(promise).catch((err) => {
        console.error('Background task failed:', err);
    });

    if (vercelWaitUntil && process.env.VERCEL) {
        vercelWaitUntil(safePromise);
    }

    return safePromise;
};

module.exports = {
    runInBackground
};
