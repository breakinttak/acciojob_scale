#!/bin/bash
# Standalone build script for Inventory service (for Vercel deployment)

set -e

echo " Building Inventory Service (Standalone)"

# Build shared packages first
echo " Building shared packages..."
cd ../../packages/config && pnpm build
cd ../logger && pnpm build
cd ../database && pnpm build
cd ../kafka-client && pnpm build
cd ../shared-types && pnpm build

# Build inventory service
echo "  Building inventory service..."
cd ../../services/inventory
pnpm build

# For Vercel, we DON'T bundle - Vercel handles node_modules
# Just ensure package.json includes all dependencies
echo " Creating deployment package..."

# Copy .env for local testing
if [ -f "../../.env" ]; then
  cp ../../.env .env 2>/dev/null || true
fi

# Copy CA certificate
if [ -f "../../ca-certificate.crt" ]; then
  cp ../../ca-certificate.crt dist/ 2>/dev/null || true
fi

echo " Standalone build complete!"
echo " Output: services/inventory/dist"
echo ""
echo "For Vercel deployment:"
echo "  vercel --prod"
echo ""
echo "For local testing:"
echo "  cd services/inventory && node dist/index.js"

