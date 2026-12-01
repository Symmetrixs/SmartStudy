from app import create_app

app = create_app()

if __name__ == "__main__":
    # use_reloader=False: Flask's debug reloader forks a second process,
    # which would start a duplicate background scheduler (see
    # app/reminders.py) and create duplicate notifications. Docker already
    # restarts the container automatically if it crashes, so the
    # reloader's hot-reload convenience isn't needed here — disabling it
    # keeps the scheduler singleton reliable.
    app.run(host="0.0.0.0", port=5000, debug=True, use_reloader=False)
