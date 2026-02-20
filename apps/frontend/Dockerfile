# Stage 1: Build the Angular application
FROM node:20-alpine AS builder

WORKDIR /app

# Copy dependency files first for better layer caching
# Since context is root, we copy from apps/frontend
COPY apps/frontend/package.json apps/frontend/package-lock.json ./

# Install dependencies
RUN npm ci

# Copy source code
# We need to copy the frontend app AND the shared backend folder
COPY apps/frontend/ ./
COPY apps/backend/shared/ ../backend/shared/

# Build production bundle
RUN npm run build

# Stage 2: Serve with nginx
FROM nginx:alpine

# Copy custom nginx configuration
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf

# Copy built assets from builder stage
COPY --from=builder /app/dist/ /usr/share/nginx/html/

EXPOSE 4200

CMD ["nginx", "-g", "daemon off;"]
