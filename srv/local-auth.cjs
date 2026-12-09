const cds = require("@sap/cds");

const SESSION_COOKIE = "teamapp-local-user";

const readCookie = (header, name) => {
  const entry = (header || "").split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(`${name}=`));

  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : undefined;
};

module.exports = (options) => {
  if (cds.env.profiles.includes("test")) {
    return require("@sap/cds/lib/srv/middlewares/auth/basic-auth")(options);
  }

  const users = options.users || {};

  return (req, res, next) => {
    const userId = readCookie(req.headers.cookie, SESSION_COOKIE);
    const user = users[userId];

    if (!user) {
      return res.status(401).json({
        error: {
          code: "LOCAL_LOGIN_REQUIRED",
          message: "Select a local development user."
        }
      });
    }

    const authenticatedUser = new cds.User({
      id: userId,
      roles: user.roles || []
    });

    cds.context.user = req.user = authenticatedUser;
    next();
  };
};
