from database.db import init_db
from spendly import create_app

app = create_app()


if __name__ == "__main__":
    init_db()
    app.run(debug=True, port=5001)
