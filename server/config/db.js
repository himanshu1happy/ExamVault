const dns = require('dns');
dns.setDefaultResultOrder('ipv4first');

const mongoose = require('mongoose');

let cached = global.__examvaultMongoose;
if (!cached) {
    cached = global.__examvaultMongoose = { conn: null, promise: null };
}

const connectDB = async () => {
    if (cached.conn && mongoose.connection.readyState === 1) {
        return cached.conn;
    }

    if (!process.env.MONGO_URI) {
        throw new Error('MONGO_URI environment variable is missing.');
    }

    if (!cached.promise) {
        cached.promise = mongoose.connect(process.env.MONGO_URI, {
            bufferCommands: false
        }).then((mongooseInstance) => {
            console.log(`🍃 MongoDB Connected Successfully: ${mongooseInstance.connection.host}`);
            return mongooseInstance;
        }).catch((error) => {
            cached.promise = null;
            throw error;
        });
    }

    try {
        cached.conn = await cached.promise;
        return cached.conn;
    } catch (error) {
        cached.promise = null;
        console.error(`❌ Database Connection Error: ${error.message}`);
        throw error;
    }
};

module.exports = connectDB;
