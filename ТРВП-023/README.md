# ТРВП-023 

Понадобятся MySQL Server 8.0.29 или новее, MySQL Workbench 8.0 и Node.js 22.9 или новее.

1. В MySQL Workbench выполните два файла из папки `ТРВП-023`: сначала `Yakovleva_schema_flowers.sql`, затем `Yakovleva_seed_flowers.sql`. После выполнения второго файла Workbench покажет `server_public_key`.
2. В `ТРВП-023/db_config.json` заполните два поля. В `serverPublicKey` вставьте значение `server_public_key` из Workbench, а в `password` — свой пароль MySQL. 
3. Откройте терминал в папке `ТРВП-023` и выполните `node server.js`. Затем откройте адрес из терминала.

Хост и порт приложения можно изменить в `ТРВП-023/public/config.js`. 
