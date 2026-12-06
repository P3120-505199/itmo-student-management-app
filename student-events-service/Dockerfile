FROM node:22-alpine
WORKDIR /app
COPY student-events-service/package.json ./package.json
RUN npm install --omit=dev
COPY student-events-service/src ./student-events-service/src
COPY node-backend/src/auth.js ./node-backend/src/auth.js
USER node
ENV STUDENT_EVENTS_PORT=3002
EXPOSE 3002
CMD ["node", "student-events-service/src/server.js"]
