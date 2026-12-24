const app = require('../server');
const connectDB = require('../server/config/db');

module.exports = async (req, res) => {
    try {
        // Restore original rewritten path if Vercel mapped /api/... -> /api/index.js?__vercel_path=...
        if (req.url) {
            const parsed = new URL(req.url, 'http://localhost');
            const forwardedPath = parsed.searchParams.get('__vercel_path');

            if (forwardedPath) {
                parsed.searchParams.delete('__vercel_path');
                if (parsed.pathname.startsWith('/api/index')) {
                    const remainingQuery = parsed.searchParams.toString();
                    req.url = remainingQuery ? `${forwardedPath}?${remainingQuery}` : forwardedPath;
                } else {
                    const remainingQuery = parsed.searchParams.toString();
                    req.url = remainingQuery ? `${parsed.pathname}?${remainingQuery}` : parsed.pathname;
                }
            }
        }

        const isHealthCheck = req.url && req.url.split('?')[0] === '/api/health';
        if (!isHealthCheck) {
            await connectDB();
        }

        return app(req, res);
    } catch (error) {
        console.error('Vercel serverless invocation error:', error);
        if (!res.headersSent) {
            return res.status(500).json({
                success: false,
                message: 'Server error while handling request.'
            });
        }
    }
};
