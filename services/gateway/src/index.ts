import express from "express"
import { AppLogger } from '@blinkut/logger';

const e = express()
e.get("/", (req, res) => {
    return res.json({ message: "hi" })
})
e.listen(8000, () => {
    const logger = new AppLogger({ serviceName: "gateway" })
    logger.info("Process running at 8000")
})

