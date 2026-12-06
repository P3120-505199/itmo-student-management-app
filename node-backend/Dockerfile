FROM node:22-alpine
WORKDIR /app/node-backend
COPY node-backend/package*.json ./
RUN npm install --omit=dev
COPY node-backend/src ./src
USER node
ENV NODE_PORT=3001
EXPOSE 3001
CMD ["node", "src/server.js"]
