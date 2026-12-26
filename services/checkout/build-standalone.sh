#!/bin/bash
# Standalone build script for Checkout service (for Vercel deployment)

set -e

echo " Building Checkout Service (Standalone)"

# Build shared packages first
echo " Building shared packages..."
cd ../../packages/config && pnpm build
cd ../logger && pnpm build
cd ../database && pnpm build
cd ../kafka-client && pnpm build
cd ../shared-types && pnpm build

# Build checkout service
echo "  Building checkout service..."
cd ../../services/checkout
pnpm build

# Bundle dependencies (inline shared packages for standalone deployment)
echo " Bundling dependencies..."
mkdir -p dist/node_modules/@blinkut

# Copy built shared packages
cp -r ../../packages/config/dist dist/node_modules/@blinkut/config
cp -r ../../packages/config/package.json dist/node_modules/@blinkut/config/
cp -r ../../packages/logger/dist dist/node_modules/@blinkut/logger
cp -r ../../packages/logger/package.json dist/node_modules/@blinkut/logger/
cp -r ../../packages/database/dist dist/node_modules/@blinkut/database
cp -r ../../packages/database/package.json dist/node_modules/@blinkut/database/
cp -r ../../packages/kafka-client/dist dist/node_modules/@blinkut/kafka-client
cp -r ../../packages/kafka-client/package.json dist/node_modules/@blinkut/kafka-client/
cp -r ../../packages/shared-types/dist dist/node_modules/@blinkut/shared-types
cp -r ../../packages/shared-types/package.json dist/node_modules/@blinkut/shared-types/

echo " Standalone build complete!"
echo " Output: services/checkout/dist"
