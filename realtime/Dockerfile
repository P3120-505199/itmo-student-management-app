FROM node:22-alpine
WORKDIR /app
COPY realtime/package.json ./package.json
RUN npm install --omit=dev
COPY realtime/src ./realtime/src
COPY node-backend/src/auth.js ./node-backend/src/auth.js
RUN mkdir -p /app/data && chown -R node:node /app/data && chmod 700 /app/data
USER node
ENV REALTIME_PORT=3002
EXPOSE 3002
CMD ["node", "realtime/src/server.js"]
