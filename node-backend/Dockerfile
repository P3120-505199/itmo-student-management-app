FROM node:22-alpine
WORKDIR /app/node-backend
COPY node-backend/package*.json ./
RUN npm install --omit=dev
COPY node-backend/src ./src
COPY realtime/src /app/realtime/src
RUN mkdir -p /app/data && chown -R node:node /app/data && chmod 700 /app/data
USER node
EXPOSE 3001
CMD ["npm","start"]
