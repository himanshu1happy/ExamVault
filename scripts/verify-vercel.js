require('dotenv').config();
const http = require('http');
const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../server/models/User');

async function verifyVercelReadiness() {
    console.log('--- STARTING VERCEL DEPLOYMENT READINESS TESTS ---');
    let passed = 0;
    let failed = 0;

    const assert = (cond, name) => {
        if (cond) {
            console.log(`[PASS] ${name}`);
            passed++;
        } else {
            console.error(`[FAIL] ${name}`);
            failed++;
        }
    };

    try {
        // Simulate Vercel environment variables BEFORE requiring api/index.js
        process.env.VERCEL = '1';
        process.env.VERCEL_URL = 'examvault-preview.vercel.app';
        process.env.VERCEL_PROJECT_PRODUCTION_URL = 'examvault.vercel.app';
        delete process.env.APP_URL;

        const handler = require('../api/index');
        assert(typeof handler === 'function', 'api/index.js exports serverless request handler function');
        assert(process.env.APP_URL === 'https://examvault.vercel.app', 'Auto-populates APP_URL from VERCEL_PROJECT_PRODUCTION_URL');

        // Start HTTP server backed by Vercel handler
        const server = http.createServer((req, res) => handler(req, res));
        await new Promise(resolve => server.listen(5096, resolve));
        const base = 'http://127.0.0.1:5096';

        // 1. Test /api/health directly
        const h1 = await fetch(`${base}/api/health`);
        const j1 = await h1.json();
        assert(h1.status === 200 && j1.ok === true, 'GET /api/health returns { ok: true }');

        // 2. Test /api/index.js rewrite restoration (?__vercel_path=/api/health)
        const h2 = await fetch(`${base}/api/index.js?__vercel_path=/api/health`);
        const j2 = await h2.json();
        assert(h2.status === 200 && j2.ok === true, 'Vercel rewrite /api/index.js?__vercel_path=/api/health restores route cleanly');

        // 3. Test CORS header for Vercel preview origin
        const corsRes = await fetch(`${base}/api/health`, {
            headers: { Origin: 'https://examvault-preview.vercel.app' }
        });
        assert(
            corsRes.status === 200 && corsRes.headers.get('access-control-allow-origin') === 'https://examvault-preview.vercel.app',
            'CORS allows Vercel preview deployment URL'
        );

        // 4. Test DB-backed route & query preservation via rewrite (?__vercel_path=/api/papers&limit=2)
        const papersRes = await fetch(`${base}/api/index.js?__vercel_path=/api/papers&limit=2`);
        const papersJson = await papersRes.json();
        assert(
            papersRes.status === 200 && papersJson.success === true && Array.isArray(papersJson.data),
            'Rewritten /api/papers?limit=2 queries MongoDB cleanly'
        );

        // 5. Test profile update (PATCH /api/auth/profile) & signed upload endpoint (POST /api/papers/upload-signature)
        const email = `vercel_test_${Date.now()}@example.com`;
        const password = 'TestPassword123';
        await User.deleteMany({ email });
        const adminUser = await User.create({
            fullname: 'Vercel Admin',
            email,
            password,
            role: 'admin',
            isVerified: true
        });

        const loginRes = await fetch(`${base}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        const loginJson = await loginRes.json();
        assert(loginRes.status === 200 && Boolean(loginJson.token), 'Login works cleanly via Vercel handler');

        const token = loginJson.token;

        // 5a. Profile details update & persistence
        const profileRes = await fetch(`${base}/api/auth/profile`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                profileDetails: {
                    city: 'New Delhi',
                    institution: 'IIT Delhi',
                    targetExam: 'JEE Advanced',
                    phone: '9999999999',
                    studyTime: 'Morning'
                }
            })
        });
        const profileJson = await profileRes.json();
        assert(
            profileRes.status === 200 &&
            profileJson.success === true &&
            profileJson.user?.profileDetails?.city === 'New Delhi',
            'PATCH /api/auth/profile persists location/city and returns updated profileDetails'
        );

        // Verify /auth/me reflects saved profileDetails
        const meRes = await fetch(`${base}/api/auth/me`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        const meJson = await meRes.json();
        assert(
            meRes.status === 200 && meJson.user?.profileDetails?.city === 'New Delhi',
            'GET /api/auth/me includes saved profileDetails'
        );

        // 5b. Direct Cloudinary signature generation (for files 4.5MB - 10MB on Vercel)
        const sigRes = await fetch(`${base}/api/papers/upload-signature`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ kind: 'paper' })
        });
        const sigJson = await sigRes.json();
        assert(
            sigRes.status === 200 &&
            sigJson.success === true &&
            Boolean(sigJson.signature) &&
            sigJson.publicId.endsWith('.pdf') &&
            sigJson.resourceType === 'raw',
            'POST /api/papers/upload-signature returns valid Cloudinary signature for direct uploads'
        );

        // Verify CSP allows api.cloudinary.com for direct uploads
        const csp = h1.headers.get('content-security-policy') || '';
        assert(csp.includes('https://api.cloudinary.com'), 'Helmet CSP connect-src allows https://api.cloudinary.com');

        // Clean up test user
        await User.deleteMany({ email });
        await new Promise(resolve => server.close(resolve));
        await mongoose.connection.close();
    } catch (err) {
        console.error('Vercel verification test error:', err);
        failed++;
    }

    console.log(`\n--- VERCEL TEST RESULTS: ${passed} PASSED, ${failed} FAILED ---`);
    process.exit(failed > 0 ? 1 : 0);
}

verifyVercelReadiness();
